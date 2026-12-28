import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type FetchPage, type HistoryPage, HistorySync, type SyncResult } from '../src/discord/history';
import type { MessageStore, StoredMessage } from '../src/storage/messageStore';
import { settle, TIMERS, until } from './answer/time';
import { GENERAL, GUILD, id, memoryStore, message } from './helpers';

const WAIT_MS = 1_500;

/** A channel that answers like Discord's message list endpoint and records what was asked for. */
interface FakeChannel {
  fetchPage: FetchPage;
  /** What was asked for, page by page: `newest`, `after 20` or `before 10`. */
  asked: string[];
  /** The messages it gave, page by page. */
  fetched: number[][];
  /** Has messages written in it, from the one after the last to this one. */
  postUpTo: (last: number) => void;
  /** Has this message and all after it deleted. */
  deleteFrom: (first: number) => void;
  /**
   * Holds the answers to what is asked for from here on, after `pages` more. `reached` is fulfilled once one waits.
   * They are let go with an error when there is one.
   */
  holdAfter: (pages: number) => { reached: Promise<void>; release: (error?: Error) => void };
}

function fakeChannel(size: number): FakeChannel {
  const numbers: number[] = [];
  const postUpTo = (last: number): void => {
    for (let n = numbers.length + 1; n <= last; n++) numbers.push(n);
  };
  const deleteFrom = (first: number): void => void numbers.splice(first - 1);
  postUpTo(size);
  const asked: string[] = [];
  const fetched: number[][] = [];
  let hold: { left: number; reach: () => void; released: Promise<void> } | undefined;
  const fetchPage: FetchPage = async (
    _channel: string,
    _guild: string,
    { limit, before, after }: Parameters<FetchPage>[2],
  ): Promise<HistoryPage> => {
    const value = (snowflake: string): number => Number(BigInt(snowflake) - BigInt(id(0)));
    asked.push(before ? `before ${value(before)}` : after ? `after ${value(after)}` : 'newest');
    if (hold && hold.left-- <= 0) {
      hold.reach();
      await hold.released;
    }
    let page = numbers;
    if (before) page = page.filter((n: number): boolean => n < value(before)).slice(-limit);
    else if (after) page = page.filter((n: number): boolean => n > value(after)).slice(0, limit);
    else page = page.slice(-limit);
    fetched.push(page);
    return { ids: page.map(id), messages: page.map((n: number): StoredMessage => message(n, `history ${n}`)) };
  };
  const holdAfter: FakeChannel['holdAfter'] = (pages: number) => {
    const reached = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    hold = { left: pages, reach: reached.resolve, released: released.promise };
    const release = (error?: Error): void => {
      hold = undefined;
      if (error) released.reject(error);
      else released.resolve();
    };
    return { reached: reached.promise, release };
  };
  return { fetchPage, asked, fetched, postUpTo, deleteFrom, holdAfter };
}

/** The history sync of a bot that was just started, and what went wrong when nobody was waiting. */
function startBot(store: MessageStore, channel: FakeChannel): { history: HistorySync; errors: unknown[] } {
  const errors: unknown[] = [];
  const onBackgroundError = (_: string, error: unknown): void => void errors.push(error);
  return { history: new HistorySync(store, channel.fetchPage, { waitMs: WAIT_MS, onBackgroundError }), errors };
}

async function setup(
  size: number,
): Promise<{ channel: FakeChannel; store: MessageStore; history: HistorySync; errors: unknown[] }> {
  const channel = fakeChannel(size);
  const { store } = await memoryStore();
  return { channel, store, ...startBot(store, channel) };
}

const sync = (history: HistorySync): Promise<SyncResult> => history.sync(GENERAL, GUILD);
/** The numbers of the messages that are stored. */
const storedIn = async (store: MessageStore): Promise<number[]> =>
  (await store.recent(GENERAL, 100_000)).map((stored: StoredMessage): number => Number(BigInt(stored.id) - BigInt(id(0))));
const upTo = (last: number): number[] => Array.from({ length: last }, (_: unknown, i: number): number => i + 1);
const allRead = (store: MessageStore) => async (): Promise<boolean> =>
  (await store.getSync(GENERAL))?.reachedStart ?? false;

// The database works beside them: it waits for no timer.
beforeEach(() => void vi.useFakeTimers(TIMERS));
afterEach(() => void vi.useRealTimers());

describe('waiting for the history of a channel', () => {
  test('takes until it is all read when that is quick, and leaves no timer behind', async () => {
    const { channel, store, history } = await setup(150);

    expect(await sync(history)).toEqual({ latest: true, complete: true });
    expect(await storedIn(store)).toEqual(upTo(150));
    expect(channel.asked).toEqual(['newest', 'before 51']);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('ends after a while for everyone who asked at once, and the rest is read once in the background', async () => {
    const { channel, store, history } = await setup(5_000);
    const held = channel.holdAfter(3);
    const told: SyncResult[] = [];

    const waiting = [sync(history), sync(history)].map((asked) => asked.then((result) => void told.push(result)));
    await held.reached;
    await vi.advanceTimersByTimeAsync(WAIT_MS - 1);
    expect(told).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await Promise.all(waiting);

    expect(told).toEqual([
      { latest: true, complete: false },
      { latest: true, complete: false },
    ]);
    expect(await storedIn(store)).toHaveLength(300);
    held.release();
    await until(allRead(store));
    expect(await storedIn(store)).toEqual(upTo(5_000));
    expect(channel.fetched.flat()).toHaveLength(5_000);
  });

  test('is not done again by those who ask while a long history is still loading', async () => {
    const { channel, store, history } = await setup(1_000);
    const held = channel.holdAfter(3);
    const first = sync(history);
    await held.reached;
    await vi.advanceTimersByTimeAsync(WAIT_MS);
    await first;

    // Nothing moves the clock here.
    expect(await sync(history)).toEqual({ latest: true, complete: false });

    held.release();
    await until(allRead(store));
  });

  test('says so when Discord has not even sent the latest messages by then, and begins anew for the next', async () => {
    const { channel, history } = await setup(20);
    const held = channel.holdAfter(0);
    const first = sync(history);
    await held.reached;
    await vi.advanceTimersByTimeAsync(WAIT_MS);
    expect(await first).toEqual({ latest: false, complete: false });

    const second = sync(history);
    await vi.advanceTimersByTimeAsync(WAIT_MS - 1);
    held.release();
    expect(await second).toMatchObject({ latest: true });
    expect(channel.asked).toEqual(['newest']);
  });

  test('ends with the failure when the channel cannot be read, and it can be tried again', async () => {
    const { channel, history, errors } = await setup(1);
    const held = channel.holdAfter(0);
    const asked = sync(history);
    await held.reached;
    held.release(new Error('Missing Access'));

    await expect(asked).rejects.toThrow('Missing Access');
    expect(errors).toEqual([]);
    expect(await sync(history)).toEqual({ latest: true, complete: true });
  });

  test('is over when it fails later, which somebody else is told then', async () => {
    const { channel, history, errors } = await setup(500);
    const held = channel.holdAfter(2);
    const asked = sync(history);
    await held.reached;
    await vi.advanceTimersByTimeAsync(WAIT_MS);
    expect(await asked).toEqual({ latest: true, complete: false });

    held.release(new Error('Discord is down.'));
    await until((): boolean => errors.length > 0);

    expect(errors).toEqual([new Error('Discord is down.')]);
    expect(await sync(history)).toEqual({ latest: true, complete: true });
  });
});

describe('someone who stops while they wait for the history', () => {
  const MISSING = new Error('Missing Access');
  /** What became of a wait: what it gave, or the error it ended with. */
  const outcome = (asked: Promise<SyncResult>): Promise<unknown> => asked.catch((error: unknown): unknown => error);

  test.each([
    ['at the same moment', 0],
    ['half a second later', 500],
    ['long after that', 10 * WAIT_MS],
  ])('is let go at once, and a failure %s is told once to whoever hears of the others', async (_, laterMs) => {
    const { channel, history, errors } = await setup(1);
    const held = channel.holdAfter(0);
    const stop = new AbortController();
    const asked = outcome(history.sync(GENERAL, GUILD, stop.signal));
    await held.reached;

    stop.abort('enough');
    if (laterMs) {
      expect(await asked).toBe('enough');
      expect(vi.getTimerCount()).toBe(0);
      await vi.advanceTimersByTimeAsync(laterMs);
    }
    held.release(MISSING);
    await settle();

    expect(await asked).toBe('enough');
    expect(errors).toEqual([MISSING]);
  });

  test('counts no more from the moment they stop, also when the failure comes before they have left', async () => {
    const { store, history, errors } = await setup(1);
    const slow = Promise.withResolvers<undefined>();
    vi.spyOn(store, 'getSync').mockReturnValueOnce(slow.promise);
    const stop = new AbortController();
    const asked = outcome(history.sync(GENERAL, GUILD, stop.signal));

    stop.abort('enough');
    slow.reject(new Error('The disk is gone.'));

    expect(await asked).toBe('enough');
    expect(errors).toEqual([new Error('The disk is gone.')]);
  });

  test('takes nothing from another who waits: that one hears of the failure, and nobody else does', async () => {
    const { channel, history, errors } = await setup(1);
    const held = channel.holdAfter(0);
    const stop = new AbortController();
    const [stopped, waiting] = [
      outcome(history.sync(GENERAL, GUILD, stop.signal)),
      outcome(history.sync(GENERAL, GUILD, new AbortController().signal)),
    ];
    await held.reached;

    stop.abort('enough');
    await settle();
    held.release(MISSING);

    expect(await Promise.all([stopped, waiting])).toEqual(['enough', MISSING]);
    await settle();
    expect(errors).toEqual([]);
  });

  test('does not end the read, neither while the latest messages load nor while older ones do', async () => {
    const { channel, store, history, errors } = await setup(1_000);
    const [first, second] = [new AbortController(), new AbortController()];
    const latest = channel.holdAfter(0);
    const one = outcome(history.sync(GENERAL, GUILD, first.signal));
    await latest.reached;
    first.abort('enough');
    latest.release();
    const older = channel.holdAfter(1);
    const two = outcome(history.sync(GENERAL, GUILD, second.signal));
    await older.reached;
    second.abort('enough as well');

    expect(await Promise.all([one, two])).toEqual(['enough', 'enough as well']);
    older.release();
    await until(allRead(store));
    expect(await storedIn(store)).toEqual(upTo(1_000));
    expect(errors).toEqual([]);
    expect(channel.asked.filter((what: string): boolean => what === 'newest')).toHaveLength(1);
  });
});

describe('after a time in which the bot heard nothing', () => {
  /** A channel of 150 messages that was read, and then 3,000 more while the bot was off. */
  const away = async (): Promise<{ channel: FakeChannel; store: MessageStore }> => {
    const { channel, store, history } = await setup(150);
    await sync(history);
    channel.postUpTo(3_150);
    channel.asked.length = 0;
    channel.fetched.length = 0;
    return { channel, store };
  };

  test('the latest messages come first, and then the gap behind them is closed', async () => {
    const { channel, store } = await away();
    const { history } = startBot(store, channel);
    const held = channel.holdAfter(1);
    const asked = sync(history);
    await held.reached;
    await vi.advanceTimersByTimeAsync(WAIT_MS);

    expect(await asked).toEqual({ latest: true, complete: false });
    expect(await storedIn(store)).toEqual([...upTo(150), ...upTo(3_150).slice(-100)]);

    held.release();
    await until(async (): Promise<boolean> => (await storedIn(store)).length === 3_150);
    expect(channel.asked.slice(0, 3)).toEqual(['newest', 'after 150', 'after 250']);
    // Nothing from before the gap is read again, and one page twice: only it shows that nothing lies in between.
    expect(channel.fetched.flat()).toHaveLength(3_100);
    expect(Math.min(...channel.fetched.flat())).toBe(151);
    expect(await sync(history)).toEqual({ latest: true, complete: true });
  });

  test.each([1, 2, 17, 30])('nothing is skipped when the bot is stopped again after %i pages', async (pages: number) => {
    const { channel, store } = await away();
    const first = startBot(store, channel);
    const held = channel.holdAfter(pages);
    const asked = sync(first.history);
    await held.reached;
    await vi.advanceTimersByTimeAsync(WAIT_MS);
    await asked;
    // Nothing comes back any more to the bot that was stopped. What is written meanwhile makes a second gap.
    channel.postUpTo(3_500);
    held.release(new Error('The bot was stopped.'));
    await until((): boolean => first.errors.length > 0);
    channel.fetched.length = 0;

    expect(await sync(startBot(store, channel).history)).toEqual({ latest: true, complete: true });

    expect(await storedIn(store)).toEqual(upTo(3_500));
    // It went on where it was, and did not begin anew.
    expect(channel.fetched.flat().length).toBeLessThanOrEqual(3_350 - 100 * (pages - 1) + 100);
  });

  test('a message that arrives while the gap is open does not hide it', async () => {
    const { channel, store } = await away();
    const first = startBot(store, channel);
    const held = channel.holdAfter(2);
    const asked = sync(first.history);
    await held.reached;
    channel.postUpTo(3_151);
    await store.upsert([message(3_151, 'live')]);
    await first.history.seen(GENERAL, id(3_151));
    held.release(new Error('The bot was stopped.'));
    await expect(asked).rejects.toThrow('stopped');

    await sync(startBot(store, channel).history);

    expect(await storedIn(store)).toEqual(upTo(3_151));
  });

  test('what was written since is there, and hardly more is asked for, when that is little', async () => {
    const { channel, store } = await setup(150);
    await sync(startBot(store, channel).history);
    channel.postUpTo(160);
    channel.asked.length = 0;

    expect(await sync(startBot(store, channel).history)).toEqual({ latest: true, complete: true });

    expect(channel.asked).toEqual(['newest']);
    expect(await storedIn(store)).toEqual(upTo(160));
  });

  test('the gap is closed also when the latest messages are deleted before that', async () => {
    const { channel, store } = await away();
    const held = channel.holdAfter(1);
    const asked = sync(startBot(store, channel).history);
    await held.reached;
    channel.deleteFrom(3_051);
    held.release();

    expect(await asked).toEqual({ latest: true, complete: true });
    expect(channel.asked.at(-1)).toBe('after 3050');
  });
});

describe('messages that arrive as events', () => {
  test('are not fetched, until a new gateway session', async () => {
    const { channel, store, history } = await setup(20);
    await sync(history);
    channel.postUpTo(21);
    await store.upsert([message(21, 'live')]);
    await history.seen(GENERAL, id(21));
    channel.asked.length = 0;

    expect(await sync(history)).toEqual({ latest: true, complete: true });
    expect(channel.asked).toEqual([]);

    channel.postUpTo(22);
    history.newSession();
    expect(await sync(history)).toEqual({ latest: true, complete: true });
    expect(channel.asked).toEqual(['newest']);
    expect(await storedIn(store)).toEqual(upTo(22));
  });

  test('and are missed while an older page is loading come before the next one, and nobody need ask for them', async () => {
    const { channel, store, history } = await setup(1_000);
    const held = channel.holdAfter(3);
    const asked = sync(history);
    await held.reached;
    await vi.advanceTimersByTimeAsync(WAIT_MS);
    await asked;

    // The connection breaks, 300 messages are written, and it is there again.
    channel.postUpTo(1_300);
    history.newSession();
    held.release();
    await until(async (): Promise<boolean> => (await storedIn(store)).length === 1_300);

    expect(channel.asked.slice(3)).toEqual(expect.arrayContaining(['newest', 'after 1000', 'after 1100']));
    await until(allRead(store));
    expect(await storedIn(store)).toEqual(upTo(1_300));
    expect((await store.getSync(GENERAL))?.newestId).toBe(id(1_300));
    // Only the read of the new session goes on: it asks again for the page that was under way, and for each other once.
    const [underWay, ...older] = channel.asked.slice(3).filter((what: string): boolean => what.startsWith('before'));
    expect(older).toContain(underWay);
    expect(new Set(older).size).toBe(older.length);
  });

  test('and are missed while the last of a gap is written down are still asked for', async () => {
    const { channel, store } = await setup(150);
    await sync(startBot(store, channel).history);
    channel.postUpTo(160);
    const { history } = startBot(store, channel);
    const written = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    const update = store.updateSync.bind(store);
    vi.spyOn(store, 'updateSync').mockImplementationOnce(async (...change): Promise<void> => {
      await update(...change);
      written.resolve();
      await released.promise;
    });
    const asked = sync(history);
    await written.promise;

    // The connection breaks, 5 messages are written, and it is there again.
    channel.postUpTo(165);
    history.newSession();
    released.resolve();
    await asked;
    await sync(history);

    expect(await storedIn(store)).toEqual(upTo(165));
  });
});

describe('a new gateway session while someone waits', () => {
  /** A bot whose request for the latest messages is held, and someone who waits for them. */
  const waiting = async () => {
    const { channel, store, history, errors } = await setup(20);
    const first = channel.holdAfter(0);
    const asked = sync(history);
    await first.reached;
    return { channel, store, history, errors, first, asked };
  };

  test('has them wait for the read that takes over, which has what was missed', async () => {
    const { channel, store, history, first, asked } = await waiting();
    let result: SyncResult | undefined;
    void asked.then((given: SyncResult): void => void (result = given));

    channel.postUpTo(25);
    history.newSession();
    first.release();
    const second = channel.holdAfter(0);
    await second.reached;
    await settle();
    expect(result).toBeUndefined();
    second.release();

    expect(await asked).toEqual({ latest: true, complete: true });
    expect(await storedIn(store)).toEqual(upTo(25));
    expect(vi.getTimerCount()).toBe(0);
  });

  test('gives them no more time than they had', async () => {
    const { history, first, asked } = await waiting();
    const began = performance.now();
    await vi.advanceTimersByTimeAsync(WAIT_MS - 100);

    history.newSession();
    await vi.advanceTimersByTimeAsync(100);

    expect(await asked).toEqual({ latest: false, complete: false });
    expect(performance.now() - began).toBe(WAIT_MS);
    first.release();
  });

  test('gives them no more time either once the latest messages are there', async () => {
    const { channel, history, first, asked } = await waiting();
    channel.postUpTo(1_000);
    const began = performance.now();
    await vi.advanceTimersByTimeAsync(WAIT_MS - 100);

    history.newSession();
    first.release();
    const second = channel.holdAfter(1);
    await second.reached;
    await settle();
    await vi.advanceTimersByTimeAsync(100);

    expect(await asked).toEqual({ latest: true, complete: false });
    expect(performance.now() - began).toBe(WAIT_MS);
    second.release();
  });

  test('gives them no more time either when a new session begins while older messages load', async () => {
    const { channel, history } = await setup(1_000);
    const first = channel.holdAfter(1);
    const asked = sync(history);
    await first.reached;
    await vi.advanceTimersByTimeAsync(WAIT_MS - 100);

    history.newSession();
    first.release();
    const second = channel.holdAfter(0);
    await second.reached;
    await vi.advanceTimersByTimeAsync(100);

    // What was written while the connection was gone is not there.
    expect(await asked).toEqual({ latest: false, complete: false });
    second.release();
  });

  test('has those who ask after it wait for the latest messages, also when there were some before it', async () => {
    const { channel, store, history } = await setup(1_000);
    const first = channel.holdAfter(1);
    const early = sync(history);
    await first.reached;
    await vi.advanceTimersByTimeAsync(WAIT_MS);
    expect(await early).toEqual({ latest: true, complete: false });

    channel.postUpTo(1_005);
    history.newSession();
    const asked = sync(history);
    first.release();

    expect(await asked).toMatchObject({ latest: true });
    expect((await storedIn(store)).at(-1)).toBe(1_005);
    await until(allRead(store));
  });

  test('takes nothing from them when the request of the old one fails, which is told all the same', async () => {
    const { channel, store, history, errors, first, asked } = await waiting();

    channel.postUpTo(25);
    history.newSession();
    first.release(new Error('The connection broke.'));

    expect(await asked).toEqual({ latest: true, complete: true });
    expect(await storedIn(store)).toEqual(upTo(25));
    expect(errors).toEqual([new Error('The connection broke.')]);
  });

  test('has them hear of it when the read that takes over fails, and nobody else', async () => {
    const { channel, history, errors, first, asked } = await waiting();

    history.newSession();
    first.release();
    const second = channel.holdAfter(0);
    await second.reached;
    second.release(new Error('Missing Access'));

    await expect(asked).rejects.toThrow('Missing Access');
    expect(errors).toEqual([]);
    expect(await sync(history)).toEqual({ latest: true, complete: true });
  });
});
