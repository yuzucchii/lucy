import { type ApiChannel, Routes } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, type Mock, test, vi } from 'vitest';
import { DISCORD_WAIT_MS } from '../../src/config';
import type { Invocation } from '../../src/chat';
import { BOB, setup, type TestWorld } from '../fakeDiscord';
import { ask, given } from './asking';
import { pause, settle, TIMERS, timeOf } from './time';

// The real one, but it can be asked what it was given.
vi.mock('../../src/context/buildContext', { spy: true });

const UNKNOWN = 'This channel is not known yet, so its messages may be missing.';
const RECORDED = 'The wifi password for the office is *correct-horse*';

let world: TestWorld;
/** What the bot logs that is trouble. */
let logged: Mock<(...line: unknown[]) => void>;

beforeEach(async () => {
  world = await setup();
  // The general channel and this thread are recorded, and nothing else is.
  await world.post('hello', { author: BOB });
  await world.services.history.sync(world.general.id, world.guild.id);
  await world.post('a secret password', { author: BOB, channelId: world.privateThread.id });
  logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
  vi.spyOn(world.client.logger, 'warn').mockReturnValue();
  vi.useFakeTimers(TIMERS);
});
afterEach(async () => {
  vi.useRealTimers();
  await world.close();
});

/** Makes Discord slow: to say what a channel is, and to answer any other request. */
function slowDown(channelMs: number, restMs: number): void {
  const { bot, client } = world;
  const fetchChannel = client.channels.fetch.bind(client.channels);
  vi.spyOn(client.channels, 'fetch').mockImplementation(async (...args) => {
    await pause(channelMs);
    return fetchChannel(...args);
  });
  const request = bot.rest.request.bind(bot.rest);
  vi.spyOn(bot.rest, 'request').mockImplementation(async (...args) => {
    await pause(restMs);
    return request(...args);
  });
}

/** Says that an answer took as long as Discord is waited for, and hardly longer. */
const expectTheLimit = (took: number): void => {
  expect(took).toBeGreaterThanOrEqual(DISCORD_WAIT_MS);
  expect(took).toBeLessThan(1.25 * DISCORD_WAIT_MS);
};

/** Has Bob, who is staff, ask in a channel. */
const askIn = ({ id }: ApiChannel, more: Partial<Invocation> = {}): Promise<unknown> =>
  ask(world, 'what is the password?', {
    channelId: id,
    asker: { id: BOB.id, name: BOB.username, roleIds: [world.staffRole.id] },
    ...more,
  });
/** The texts the model was given of what matches the question. */
const found = (): string[] => given().searchHits.map(({ content }) => content);

describe('a question in a channel that is not recorded yet', () => {
  test('waits for Discord once: what is recorded is checked while the channel is looked up', async () => {
    slowDown(1_000, 1_000);

    // One after the other would take two seconds.
    expect(await timeOf(askIn(world.staff))).toBeLessThan(DISCORD_WAIT_MS);

    expect(found()).toEqual(expect.arrayContaining([RECORDED, 'a secret password']));
    expect(given().notes).not.toContain(UNKNOWN);
    expect(await world.services.store.hasChannel(world.staff.id)).toBe(true);
    expect(logged).not.toHaveBeenCalled();
  });

  test('is answered within the limit when Discord says nothing at all, which the log has and the model is told', async () => {
    slowDown(60_000, 60_000);

    expectTheLimit(await timeOf(askIn(world.staff)));

    expect(found()).toContain(RECORDED);
    expect(given().notes).toContain(UNKNOWN);
    expect(logged).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(`what channel ${world.staff.id} is`),
      new Error('Discord did not say so in time.'),
    );
  });

  test('is answered from that channel too, once it is known who may read it', async () => {
    await world.services.store.deleteChannel(world.privateThread.id);
    slowDown(600, 600);

    // What the thread is and who is in it can only be asked for one after the other.
    const took = await timeOf(askIn(world.privateThread));

    expect(took).toBeGreaterThanOrEqual(1_200);
    expect(took).toBeLessThan(DISCORD_WAIT_MS);
    expect(given().recent.map(({ content }) => content)).toEqual(['a secret password']);
    expect(given().notes).toEqual([]);
    // The channels that were recorded are not checked again for that.
    expect(world.bot.restCalls(Routes.fetchThreadMember)).toHaveLength(1);
  });

  test('does not wait for both beyond the one limit, and the next question has what came after it', async () => {
    await world.services.store.deleteChannel(world.privateThread.id);
    slowDown(1_000, 1_000);

    expectTheLimit(await timeOf(askIn(world.privateThread)));
    expect(given().recent).toEqual([]);
    expect(given().notes).toContain(UNKNOWN);
    await vi.advanceTimersByTimeAsync(1_000);
    await settle();

    // Nothing is asked of Discord any more, which would take a second.
    expect(await timeOf(askIn(world.privateThread))).toBeLessThan(1_000);
    expect(given().recent.map(({ content }) => content)).toEqual(['a secret password']);
    expect(world.bot.restCalls(Routes.fetchThreadMember)).toHaveLength(1);
  });

  test('shows nothing of that channel to someone who may not read it', async () => {
    await world.post('between us', { author: BOB, channelId: world.staff.id, roles: [world.staffRole.id] });
    const { channelsIn } = world.services.store;
    // As if the bot had recorded what was written there, but not the channel itself before it was asked.
    vi.spyOn(world.services.store, 'channelsIn').mockImplementationOnce(async (guildId) =>
      (await channelsIn.call(world.services.store, guildId)).filter(({ id }) => id !== world.staff.id),
    );

    await timeOf(askIn(world.staff, { asker: { id: BOB.id, name: BOB.username, roleIds: [] } }));

    expect(given().recent).toEqual([]);
    expect(world.model.prompts.at(-1)).not.toContain('between us');
    expect(found()).toContain(RECORDED);
  });

  test('has a line in the log for a failure that comes after the answer', async () => {
    const slow = Promise.withResolvers<never>();
    vi.spyOn(world.client.channels, 'fetch').mockReturnValue(slow.promise);
    expectTheLimit(await timeOf(askIn(world.staff)));
    logged.mockClear();

    slow.reject(new Error('Discord is down.'));
    await settle();

    expect(logged).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(`what channel ${world.staff.id} is`),
      new Error('Discord is down.'),
    );
  });

  test('leaves neither a timer nor a line in the log when it is stopped meanwhile', async () => {
    const stop = new AbortController();
    vi.spyOn(world.client.channels, 'fetch').mockReturnValue(new Promise((): void => undefined));
    const asking = askIn(world.staff, { signal: stop.signal });
    await settle();
    stop.abort();
    await asking;

    await settle();

    expect(vi.getTimerCount()).toBe(0);
    expect(logged).not.toHaveBeenCalled();
  });
});
