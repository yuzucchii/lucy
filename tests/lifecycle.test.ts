import { afterEach, describe, expect, test, vi } from 'vitest';
import { startServices, stopServices } from '../src/lifecycle';
import { type WarmOptions, warmMalachite } from '../src/malachite/warm';
import { ALICE, BOB, OWNER, setup, type TestWorld } from './fakeDiscord';
import { fakeMalachite } from './fakeMalachite';

const HOUR = 60 * 60_000;

/** Lets everything run that can. */
const settle = (): Promise<void> => new Promise<void>((done: () => void): void => void setImmediate(done));

/** Has Bob's access run out in an hour, which the bot sets a timer for. */
async function letBobInForAnHour({ services }: TestWorld): Promise<void> {
  const expiresAt = Date.now() + HOUR;
  await services.access.save(OWNER.id, { kind: 'user', id: BOB.id }, { level: 'member', expiresAt });
}

describe('starting and stopping the bot', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('twice in one process leaves no timer behind, whatever the bot was waiting for', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });

    for (const round of [1, 2]) {
      const world = await setup({ malachite: fakeMalachite().client });
      const before = vi.getTimerCount();
      await world.start();
      vi.spyOn(world.services.lucy, 'secure').mockRejectedValue(new Error('Discord does not answer.'));
      vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
      // One timer each for the next look at what agents have said, for that at the reminders that are due, and for the
      // end of Bob's access.
      await letBobInForAnHour(world);
      expect(vi.getTimerCount(), `round ${round}`).toBe(before + 3);
      // The end has come, and the private channels could not follow: a timer for the next try.
      await vi.advanceTimersByTimeAsync(HOUR);
      expect(world.client.logger.error).toHaveBeenCalledWith(expect.stringContaining('Trying again'), expect.anything());

      await world.close();

      expect(vi.getTimerCount(), `round ${round}`).toBe(0);
    }
  });

  test('on the same database, where the second start goes on with what the first has left', async () => {
    const world = await setup();
    await world.start();
    await world.services.people.setTimeZone(ALICE.id, 'Tokyo');

    await world.restart();

    expect(await world.services.people.timeZoneOf(ALICE.id)).toEqual({ zone: 'Asia/Tokyo', own: true });
    await world.close();
  });

  test('starts what the bot does by itself only once it is connected', async () => {
    const world = await setup();
    const { access, agentChannels, lucy, reminders } = world.services;
    const starts = [access, agentChannels, lucy, reminders].map((service) => vi.spyOn(service, 'start'));

    await world.post('hello', { mention: true });
    for (const start of starts) expect(start).not.toHaveBeenCalled();

    await world.start();
    for (const start of starts) expect(start).toHaveBeenCalledOnce();
    await world.close();
  });

  test('closes the database only when everything that may write to it has ended', async () => {
    const world = await setup();
    const { store, reminders, running } = world.services;
    startServices(world.services);
    const answer = running.begin(ALICE.id);
    const sending = Promise.withResolvers<void>();
    vi.spyOn(reminders, 'stop').mockReturnValue(sending.promise);
    const close = vi.spyOn(store, 'close');

    const stopping = stopServices(world.services);
    await settle();

    expect(answer.signal.aborted).toBe(true);
    sending.resolve();
    await settle();
    // What was written of the answer is still being put into its last message.
    expect(close).not.toHaveBeenCalled();
    answer.end();
    await stopping;
    expect(close).toHaveBeenCalledOnce();
  });

  test('waits five seconds for an answer that does not end, and no longer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const world = await setup();
    const { store, running } = world.services;
    running.begin(ALICE.id);
    const close = vi.spyOn(store, 'close');

    const stopping = stopServices(world.services);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await stopping;

    expect(close).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  test('closes the database also when something cannot be ended, and says what', async () => {
    const world = await setup();
    const failure = new Error('The queue is stuck.');
    vi.spyOn(world.services.agentChannels, 'stop').mockRejectedValue(failure);
    const close = vi.spyOn(world.services.store, 'close');

    await expect(stopServices(world.services)).rejects.toBe(failure);

    expect(close).toHaveBeenCalledOnce();
  });
});

describe('asking Malachite beforehand', () => {
  /** Something whose load fails with a line. */
  const failing = (line: string): NonNullable<WarmOptions['malachite']> => ({
    warm: (onFailure: (line: string) => void): void => onFailure(line),
  });

  test('says in one line for the log what failed', () => {
    const notes: string[] = [];

    warmMalachite({
      malachite: failing('no answer'),
      cli: failing('no such file'),
      onNote: (line: string): void => void notes.push(line),
    });

    expect(notes).toEqual([
      'Could not list the tools of Malachite: no answer',
      'Could not list the commands of Malachite: no such file',
    ]);
  });

  test('asks only for what is set up', () => {
    const warm = vi.fn<(onFailure: (line: string) => void) => void>();
    const onNote = vi.fn<(line: string) => void>();

    warmMalachite({ onNote });
    warmMalachite({ cli: { warm }, onNote });

    expect(warm).toHaveBeenCalledOnce();
    expect(onNote).not.toHaveBeenCalled();
  });
});
