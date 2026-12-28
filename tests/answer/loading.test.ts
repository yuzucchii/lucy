import { Routes } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DISCORD_WAIT_MS } from '../../src/config';
import type { StoredMessage } from '../../src/storage/messageStore';
import { ALICE, BOB, setup, type TestWorld } from '../fakeDiscord';
import { id } from '../helpers';
import { ask, given } from './asking';
import { TIMERS, until } from './time';

// The real one, but it can be asked what it was given.
vi.mock('../../src/context/buildContext', { spy: true });

const OLDER_MISSING = 'Older messages of this channel are still being loaded, so search may miss some.';
const LATEST_MISSING = 'The latest messages of this channel are still being loaded, so some may be missing.';

let world: TestWorld;

beforeEach(async () => {
  world = await setup();
});
afterEach(async () => {
  vi.useRealTimers();
  await world.close();
});

/** Holds a page of the messages before or after another one, once this many of them have passed. */
const holdAfter = (pages: number, side: 'before' | 'after'): ReturnType<TestWorld['bot']['rest']['gateNext']> => {
  // The fake looks at a request more than once.
  const seen = new Set<number>();
  return world.bot.rest.gateNext(({ route, query, seq }): boolean => {
    if (!route.endsWith('/messages') || query?.[side] === undefined) return false;
    return seen.add(seq).size > pages;
  });
};
/** The texts that are stored of the general channel, but for what was said to the bot and by it. */
const stored = async (): Promise<string[]> =>
  (await world.services.store.recent(world.general.id, 100_000)).flatMap(
    ({ content, botExchange }: StoredMessage): string[] => (botExchange ? [] : [content]),
  );
const numbered = (word: string, count: number): string[] =>
  Array.from({ length: count }, (_: unknown, i: number): string => `${word} ${i + 1}`);
/** The last texts of the channel that the model was given. */
const latest = (count: number): string[] => given().recent.slice(-count).map(({ content }) => content);

describe('an answer in a channel with 50 pages of history that nobody has read yet', () => {
  test('comes after a while for two people who ask at once, and the rest is loaded once behind it', async () => {
    await world.bot.seed((seeded) => {
      for (let n = 2; n <= 5_000; n++) {
        seeded.registerMessage(world.general.id, { id: id(n), author: BOB, content: `old ${n}` });
      }
    });
    vi.useFakeTimers(TIMERS);
    const held = holdAfter(3, 'before');

    const asking = [ALICE, BOB].map((author) => world.post('what is new?', { author, mention: true }));
    await held.hit;
    await vi.advanceTimersByTimeAsync(DISCORD_WAIT_MS - 1);
    expect(world.model.requests).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    await Promise.all(asking);

    expect(world.shown(world.general.id)).toHaveLength(2);
    expect(latest(2)).toEqual(expect.arrayContaining(['old 5000']));
    expect(given().notes).toEqual([OLDER_MISSING]);

    held.release();
    await until(async () => (await world.services.store.getSync(world.general.id))?.reachedStart ?? false);
    expect(await stored()).toHaveLength(5_000);
    // Each page was asked for once, however many wanted it: 50 of messages, and what the questions add to them.
    expect(world.bot.restCalls(Routes.fetchMessages).length).toBeLessThanOrEqual(52);
    await ask(world, 'and now?');
    expect(given().notes).toEqual([]);
  });

  test('does not wait for the latest messages either when Discord is that slow, and the model is told', async () => {
    vi.useFakeTimers(TIMERS);
    const held = world.bot.rest.gateNext(Routes.fetchMessages);
    const asking = world.post('what is new?', { mention: true });
    await held.hit;
    await vi.advanceTimersByTimeAsync(DISCORD_WAIT_MS);
    await asking;

    expect(given().notes).toEqual([LATEST_MISSING]);
    held.release();
  });
});

describe('after 3,000 messages were written while the bot was off', () => {
  const away = numbered('meanwhile', 3_000);
  /** Has the bot read the channel, and stops it while the messages are written. */
  const writeMeanwhile = async (): Promise<void> => {
    await ask(world, 'hello');
    await world.restart(async () => {
      for (const text of away) await world.post(text, { author: BOB });
    });
  };

  test('the latest are in the prompt at once, and the gap behind them is closed later', async () => {
    await writeMeanwhile();
    expect(await stored()).toHaveLength(1);
    vi.useFakeTimers(TIMERS);
    const held = holdAfter(0, 'after');

    const asking = ask(world, 'what is new?');
    await held.hit;
    await vi.advanceTimersByTimeAsync(DISCORD_WAIT_MS);
    await asking;

    expect(latest(30)).toEqual(away.slice(-30));
    expect(given().notes).toEqual([OLDER_MISSING]);
    expect(await stored()).toHaveLength(101);

    held.release();
    await until(async () => (await stored()).length === 3_001);
    expect((await stored()).slice(1)).toEqual(away);
  });

  test('nothing is skipped when the bot is stopped while it closes the gap', async () => {
    await writeMeanwhile();
    vi.useFakeTimers(TIMERS);
    // What is held never comes back: the bot has ended by then.
    const held = holdAfter(5, 'after');
    const asking = ask(world, 'what is new?');
    await held.hit;
    await vi.advanceTimersByTimeAsync(DISCORD_WAIT_MS);
    await asking;
    vi.useRealTimers();
    expect((await stored()).length).toBeLessThan(700);

    await world.restart(async () => {
      await world.post('once more', { author: BOB });
    });
    world.bot.rest.clearActions();
    await ask(world, 'and now?');
    await until(async () => (await stored()).length === 3_002);

    expect((await stored()).slice(1)).toEqual([...away, 'once more']);
    // It went on where it was: 25 pages are left of the gap, and the latest one comes before them.
    expect(world.bot.restCalls(Routes.fetchMessages).length).toBeLessThanOrEqual(27);
  });
});
