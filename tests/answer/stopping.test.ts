import { Routes } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DISCORD_WAIT_MS, FILES_STATUS_MS } from '../../src/config';
import type { ReadFiles } from '../../src/files';
import { BOB, OWNER, setup, type TestWorld } from '../fakeDiscord';
import { ask, textOf } from './asking';
import { settle, TIMERS } from './time';

const NO_FILES: ReadFiles = { pictures: [], texts: [], notes: [] };
const files = [{ name: 'a.txt', url: 'https://example.com/a.txt', size: 3 }];
/** What never ends. */
const never = <T>(): Promise<T> => new Promise<T>((): void => undefined);

let world: TestWorld;
/** What the question replies to. */
let replyToId: string;
/** Lets go what a test holds. */
let release: () => void;

beforeEach(async () => {
  world = await setup({ allowed: [[BOB, 'admin']] });
  vi.spyOn(world.services.gate, 'isSetUp').mockReturnValue(true);
  vi.spyOn(world.services.gate, 'commandLineTool').mockResolvedValue(undefined);
  vi.spyOn(world.services.gate, 'tools').mockResolvedValue([]);
  vi.spyOn(world.services.files, 'read').mockResolvedValue(NO_FILES);
  replyToId = await world.post('where do I find the password?', { author: BOB });
  await world.post('a secret password', { author: BOB, channelId: world.privateThread.id });
  release = (): void => undefined;
  // From here on time stands still, unless a test moves it.
  vi.useFakeTimers(TIMERS);
});
afterEach(async () => {
  release();
  vi.useRealTimers();
  await world.close();
});

/** Holds the next request of a kind to Discord until it is let go. */
const hold = (route: (typeof Routes)[keyof typeof Routes]): void => {
  ({ release } = world.bot.rest.gateNext(route));
};

describe('a question that is stopped while its answer is gathered', () => {
  test.each<[string, () => unknown]>([
    ['the history', () => hold(Routes.fetchMessages)],
    ['what it replies to', () => hold(Routes.fetchMessage)],
    ['who is in a private thread', () => hold(Routes.fetchThreadMember)],
    ['the files', () => vi.spyOn(world.services.files, 'read').mockImplementation(never)],
    ['the server notes', () => vi.spyOn(world.services.knowledge, 'forPrompt').mockImplementation(never)],
    ['the notes about people', () => vi.spyOn(world.services.profiles, 'read').mockImplementation(never)],
    ['the personality', () => vi.spyOn(world.services.soul, 'personality').mockImplementation(never)],
    ['the time zone', () => vi.spyOn(world.services.people, 'timeZoneOf').mockImplementation(never)],
    ['the search', () => vi.spyOn(world.services.search, 'search').mockImplementation(never)],
    ['the command line', () => vi.spyOn(world.services.gate, 'commandLineTool').mockImplementation(never)],
    ['the tools of Malachite', () => vi.spyOn(world.services.gate, 'tools').mockImplementation(never)],
  ])('is over at once while %s is read, and neither the model nor the log hears of it', async (_, holdIt) => {
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
    const stop = new AbortController();
    let answer: string | undefined;
    holdIt();

    void ask(world, 'what is the password?', { replyToId, files, signal: stop.signal }, BOB).then(
      (given) => void (answer = textOf(given)),
    );
    await settle();
    expect(answer).toBeUndefined();
    stop.abort();
    await settle();

    expect(answer).toBe('-# Stopped.');
    expect(world.model.requests).toEqual([]);
    expect(logged).not.toHaveBeenCalled();
  });

  test('begins nothing more: what was waiting for the held part is not even asked for', async () => {
    hold(Routes.fetchMessages);
    const [search, recent] = [vi.spyOn(world.services.search, 'search'), vi.spyOn(world.services.store, 'recent')];
    const stop = new AbortController();
    const answering = ask(world, 'what is the password?', { signal: stop.signal }, BOB);
    await settle();

    stop.abort();
    await answering;
    release();
    await settle();

    expect(search).not.toHaveBeenCalled();
    expect(recent).not.toHaveBeenCalled();
  });

  test('follows no reply any further', async () => {
    const ids = [replyToId];
    for (let n = 1; n < 5; n++) ids.push(await world.post(`reply ${n}`, { author: BOB, replyTo: ids.at(-1) }));
    hold(Routes.fetchMessage);
    const stop = new AbortController();
    const answering = ask(world, 'and?', { replyToId: ids.at(-1), signal: stop.signal }, BOB);
    await settle();

    stop.abort();
    await answering;
    release();
    await settle();

    expect(world.bot.restCalls(Routes.fetchMessage)).toHaveLength(1);
  });

  test('is not even begun when it was stopped before that', async () => {
    const read = vi.spyOn(world.services.knowledge, 'forPrompt');

    expect(textOf(await ask(world, 'hello', { files, signal: AbortSignal.abort() }, BOB))).toBe('-# Stopped.');

    expect(read).not.toHaveBeenCalled();
    expect(world.bot.restCalls(Routes.fetchMessages)).toEqual([]);
    expect(world.model.requests).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('a history that cannot be read once a question was stopped', () => {
  /** Has the bot ask for the history of the channel, which fails when it is let go. */
  const failWhenReleased = (): void => {
    world.bot.rest.fail(Routes.fetchMessages, { status: 403, code: 50001, message: 'Missing Access' });
    hold(Routes.fetchMessages);
  };
  const LOG = 'history of channel';

  test.each([0, 500, 2 * DISCORD_WAIT_MS])('is in the log once when that fails %i ms later', async (laterMs) => {
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
    const stop = new AbortController();
    failWhenReleased();
    const answering = ask(world, 'hello', { signal: stop.signal }, BOB);
    await settle();

    stop.abort();
    await answering;
    await vi.advanceTimersByTimeAsync(laterMs);
    expect(logged).not.toHaveBeenCalled();
    release();
    await settle();

    expect(logged).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(LOG), expect.anything());
  });

  test('is in the log once as well when somebody else goes on waiting, whose answer comes without it', async () => {
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
    const stop = new AbortController();
    failWhenReleased();
    const stopped = ask(world, 'hello', { signal: stop.signal }, BOB);
    const waiting = ask(world, 'hello', {}, OWNER);
    await settle();

    stop.abort();
    expect(textOf(await stopped)).toBe('-# Stopped.');
    release();
    await waiting;
    await settle();

    expect(logged).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(LOG), expect.anything());
    expect(world.model.prompts).toEqual([
      expect.stringContaining('Not all of the history of this channel could be read, so messages may be missing.'),
    ]);
  });
});

describe('reading the files of a question', () => {
  test('is told to whoever asks once it takes more than half a second, and only then', async () => {
    const read = Promise.withResolvers<ReadFiles>();
    vi.spyOn(world.services.files, 'read').mockReturnValue(read.promise);
    const lines: string[] = [];
    const onStatus = (line: string): void => void lines.push(line);
    const answering = ask(world, 'what is this?', { files, onStatus }, BOB);
    await settle();

    await vi.advanceTimersByTimeAsync(FILES_STATUS_MS - 1);
    expect(lines).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(lines).toEqual(['reading the files']);

    read.resolve(NO_FILES);
    await answering;
    await vi.advanceTimersByTimeAsync(DISCORD_WAIT_MS);
    expect(lines).toEqual(['reading the files']);
  });

  test('is not spoken of when it was quick, when there are none and once the question was stopped', async () => {
    const onStatus = vi.fn();
    await ask(world, 'what is this?', { files, onStatus }, BOB);
    await ask(world, 'hello', { onStatus }, BOB);
    vi.spyOn(world.services.files, 'read').mockImplementation(never);
    const stop = new AbortController();
    const answering = ask(world, 'what is this?', { files, onStatus, signal: stop.signal }, BOB);
    await settle();
    stop.abort();
    await answering;

    await vi.advanceTimersByTimeAsync(2 * DISCORD_WAIT_MS);

    expect(onStatus).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
