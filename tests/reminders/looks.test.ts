import { Routes } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ALICE } from '../fakeDiscord';
import { HOUR, openTexts, remind, type ReminderWorld, reminderWorld } from './reminderWorld';

describe('looking for reminders that are due', () => {
  let world: ReminderWorld;
  beforeEach(async () => {
    world = await reminderWorld();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] });
  });
  afterEach(async () => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    await world.close();
  });

  const inGeneral = (): string[] => world.shown(world.general.id).map(({ content }) => content);
  const looks = (): number => vi.mocked(world.services.reminders.sendDue).mock.calls.length;
  const watch = (): void => void vi.spyOn(world.services.reminders, 'sendDue');

  /** Waits in real time, while the fake clock stands still: `vi.waitFor` would move it. */
  const until = async (isSo: () => boolean): Promise<void> => {
    const late = Date.now() + 10_000;
    while (!isSo()) {
      if (Date.now() > late) throw new Error('It did not come to that.');
      await new Promise<void>((resolve) => setImmediate(resolve));
    }
  };
  /** Waits until a look has ended and the timer for the next one runs. */
  const resting = (): Promise<void> => until(() => vi.getTimerCount() === 1);

  /** Keeps Discord from answering the next new message until it is let go. */
  const holdMessage = (): { reached: Promise<void>; release: () => void } => {
    const { messages } = world.client;
    const write = messages.write.bind(messages);
    const reached = Promise.withResolvers<void>();
    const held = Promise.withResolvers<void>();
    vi.spyOn(messages, 'write').mockImplementationOnce(async (...sent) => {
      reached.resolve();
      await held.promise;
      return write(...sent);
    });
    return { reached: reached.promise, release: held.resolve };
  };

  test('happens at the start and every ten seconds, also when it is started twice', async () => {
    watch();
    world.services.reminders.start();
    world.services.reminders.start();
    await resting();
    expect(looks()).toBe(1);

    await remind(world);
    world.clock.now += HOUR;
    await vi.advanceTimersByTimeAsync(9_999);
    expect(looks()).toBe(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(looks()).toBe(2);
    await resting();
    expect(inGeneral()).toEqual([`⏰ <@${ALICE.id}> water the plants`]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(looks()).toBe(3);
  });

  test('happens one at a time: the next begins when one that took longer has ended', async () => {
    await remind(world);
    world.clock.now += HOUR;
    const { reached, release } = holdMessage();
    watch();
    world.services.reminders.start();
    await reached;

    await vi.advanceTimersByTimeAsync(60_000);
    expect(looks()).toBe(1);
    // Whoever asks meanwhile waits for the same look.
    const same = world.services.reminders.sendDue();
    release();
    await same;

    // It took longer than ten seconds, so the next one follows at once.
    await resting();
    await vi.advanceTimersByTimeAsync(0);
    expect(looks()).toBe(3);
    expect(inGeneral()).toHaveLength(1);
  });

  test('goes on after one that failed, and says so in the log', async () => {
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
    vi.spyOn(world.services.reminders, 'sendDue').mockRejectedValueOnce(new Error('disk full'));
    world.services.reminders.start();
    await resting();
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('Could not look'), expect.anything());

    await vi.advanceTimersByTimeAsync(10_000);
    expect(looks()).toBe(2);
  });

  test('ends with the bot, once what is being sent is sent and noted, and sends no more', async () => {
    await remind(world, { text: 'first' });
    await remind(world, { text: 'second' });
    world.clock.now += HOUR;
    const { reached, release } = holdMessage();
    world.services.reminders.start();
    await reached;

    let ended = false;
    const stopping = world.services.reminders.stop().then(() => (ended = true));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(ended).toBe(false);
    release();
    await stopping;

    expect(inGeneral()).toEqual([`⏰ <@${ALICE.id}> first`]);
    expect(await openTexts(world)).toEqual(['second']);
    await vi.advanceTimersByTimeAsync(60_000);
    await world.services.reminders.sendDue();
    expect(world.bot.restCalls(Routes.createMessage)).toHaveLength(1);
  });
});
