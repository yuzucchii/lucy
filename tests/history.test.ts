import { describe, expect, test } from 'vitest';
import { type FetchPage, type HistoryPage, HistorySync } from '../src/discord/history';
import type { MessageStore, StoredMessage } from '../src/storage/messageStore';
import { GENERAL, GUILD, id, memoryStore, message } from './helpers';

/** A channel that answers like Discord's message list endpoint and records what was asked for. */
interface FakeChannel {
  fetchPage: FetchPage;
  fetched: number[];
  post: (n: number) => void;
}

function fakeChannel(size: number): FakeChannel {
  const numbers = Array.from({ length: size }, (_: unknown, i: number): number => i + 1);
  const fetched: number[] = [];
  const fetchPage: FetchPage = async (
    _channel: string,
    _guild: string,
    { limit, before, after }: Parameters<FetchPage>[2],
  ): Promise<HistoryPage> => {
    const value = (snowflake: string): number => Number(BigInt(snowflake) - BigInt(id(0)));
    let page = numbers;
    if (before) page = page.filter((n: number): boolean => n < value(before)).slice(-limit);
    else if (after) page = page.filter((n: number): boolean => n > value(after)).slice(0, limit);
    else page = page.slice(-limit);
    fetched.push(...page);
    return { ids: page.map(id), messages: page.map((n: number): StoredMessage => message(n, `history ${n}`)) };
  };
  return {
    fetchPage,
    fetched,
    post: (n: number): void => {
      numbers.push(n);
    },
  };
}

async function setup(
  size: number,
  foregroundPages: number = 2,
): Promise<{ channel: FakeChannel; store: MessageStore; history: HistorySync; errors: unknown[] }> {
  const channel = fakeChannel(size);
  const { store } = await memoryStore();
  const errors: unknown[] = [];
  const history = new HistorySync(store, channel.fetchPage, {
    foregroundPages,
    onBackgroundError: (_: string, error: unknown): void => {
      errors.push(error);
    },
  });
  return { channel, store, history, errors };
}

const finished = async (store: MessageStore): Promise<void> => {
  while (!(await store.getSync(GENERAL))?.reachedStart) await new Promise(setImmediate);
};

describe('history backfill', () => {
  test('answers after the newest pages and reads the rest in the background, each message once', async () => {
    const { channel, store, history } = await setup(750);

    expect(await history.sync(GENERAL, GUILD)).toEqual({ complete: false });
    await finished(store);

    expect(await store.recent(GENERAL, 1_000)).toHaveLength(750);
    expect(channel.fetched).toHaveLength(750);
    expect(new Set(channel.fetched).size).toBe(750);
  });

  test('after a restart fetches only what is new', async () => {
    const { channel, store } = await setup(150);
    const run = (): Promise<{ complete: boolean }> =>
      new HistorySync(store, channel.fetchPage, { foregroundPages: 5, onBackgroundError: (): void => {} }).sync(
        GENERAL,
        GUILD,
      );
    await run();
    for (let n = 151; n <= 380; n++) channel.post(n);
    channel.fetched.length = 0;

    expect(await run()).toEqual({ complete: true });
    expect(channel.fetched).toEqual(Array.from({ length: 230 }, (_: unknown, i: number): number => 151 + i));
  });

  test('does not fetch messages that arrived as events, until a new gateway session', async () => {
    const { channel, store, history } = await setup(20);
    await history.sync(GENERAL, GUILD);
    channel.post(21);
    await store.upsert([message(21, 'live')]);
    await history.seen(GENERAL, id(21));
    channel.fetched.length = 0;

    await history.sync(GENERAL, GUILD);
    expect(channel.fetched).toEqual([]);

    channel.post(22);
    history.newSession();
    await history.sync(GENERAL, GUILD);
    expect(channel.fetched).toEqual([22]);
  });

  test('reports a channel it cannot read, and can try again', async () => {
    const { store } = await memoryStore();
    let allowed = false;
    const history = new HistorySync(
      store,
      async (): Promise<HistoryPage> => {
        if (!allowed) throw new Error('Missing Access');
        return { ids: [id(1)], messages: [message(1, 'finally')] };
      },
      { foregroundPages: 1, onBackgroundError: (): void => {} },
    );

    await expect(history.sync(GENERAL, GUILD)).rejects.toThrow('Missing Access');
    allowed = true;
    expect(await history.sync(GENERAL, GUILD)).toEqual({ complete: true });
  });
});
