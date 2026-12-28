import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import type { MessageStore, StoredMessage } from '../src/storage/messageStore';
import { idAt, timeOf } from '../src/storage/snowflake';
import { GENERAL, GUILD, id, memoryStore, message, STAFF } from './helpers';

describe('message store', () => {
  test('returns a stored message exactly, with a snowflake beyond the safe integer range', async () => {
    const { store } = await memoryStore();
    const original = message(7, 'Line one\n\n  **two**  <@123> ```js\nx()\n```', {
      attachments: [{ name: 'plan.pdf', url: 'https://cdn.example/plan.pdf' }],
    });
    await store.upsert([original]);

    expect(await store.get(id(7))).toEqual(original);
    expect(await store.recent(GENERAL, 5)).toEqual([original]);
  });

  test('keeps the database across restarts', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'chatbot-'));
    try {
      const path = join(directory, 'nested', 'chat.db');
      const first = await memoryStore(path);
      await first.store.upsert([message(1, 'the launch code is swordfish')]);
      await first.store.close();

      const second = await memoryStore(path);
      expect(await second.find('swordfsh')).toEqual(['the launch code is swordfish']);
      await second.store.close();
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  test('applies edits to the search index and ignores an older version arriving late', async () => {
    const { store, find } = await memoryStore();
    await store.upsert([message(1, 'we meet at the library')]);
    await store.upsert([message(1, 'we meet at the cafeteria', { editedAt: 5_000 })]);
    await store.upsert([message(1, 'we meet at the library')]);

    expect((await store.get(id(1)))?.content).toBe('we meet at the cafeteria');
    expect(await find('cafeteria')).toEqual(['we meet at the cafeteria']);
    expect(await find('library')).toEqual([]);
  });

  test('forgets deleted messages, also when a stale history page brings them again', async () => {
    const { store, find } = await memoryStore();
    await store.upsert([message(1, 'secret password hunter2'), message(2, 'hello there')]);
    await store.delete([id(1)]);
    await store.upsert([message(1, 'secret password hunter2')]);

    expect(await store.get(id(1))).toBeUndefined();
    expect(await find('password')).toEqual([]);
  });

  test('removes a deleted channel together with its threads', async () => {
    const { store, find } = await memoryStore();
    const thread = '900000000000000099';
    await store.saveChannel({ id: thread, guildId: '900000000000000001', threadParentId: GENERAL, privateThread: false });
    await store.upsert([message(1, 'penguin in the channel'), message(2, 'penguin in the thread', { channelId: thread })]);
    await store.deleteChannel(GENERAL);

    expect(await find('penguin', [GENERAL, thread])).toEqual([]);
    expect(await store.channelsIn('900000000000000001')).toEqual([]);
  });
});

describe('all messages of one person', () => {
  const ALICE = '800000000000000001';
  const BOB = '800000000000000002';
  const ELSEWHERE = '900000000000000002';
  let memory: Awaited<ReturnType<typeof memoryStore>>;

  /** So many messages of a person, the first with the number `from`. */
  const written = (from: number, count: number, overrides: Partial<StoredMessage> = {}): StoredMessage[] =>
    Array.from({ length: count }, (_: unknown, i: number) => message(from + i, `penguin ${from + i}`, overrides));

  beforeEach(async () => {
    memory = await memoryStore();
    await memory.store.upsert([
      ...written(1_000, 450),
      ...written(2_000, 3, { guildId: ELSEWHERE, channelId: STAFF }),
      ...written(3_000, 2, { authorId: BOB, authorName: 'bob' }),
    ]);
  });
  afterEach(() => memory.store.close());

  test('are counted, those of the server asked about by themselves', async () => {
    const { store } = memory;
    expect(await store.tallyOf(ALICE, GUILD)).toEqual({ here: 450, elsewhere: 3 });
    expect(await store.tallyOf(BOB, ELSEWHERE)).toEqual({ here: 0, elsewhere: 2 });
    expect(await store.tallyOf('800000000000000009', GUILD)).toEqual({ here: 0, elsewhere: 0 });
  });

  test('are removed in every server and from the search, and those of others stay', async () => {
    const { store, find } = memory;

    expect(await store.deleteAllOf(ALICE)).toEqual({ removed: 453, complete: true });

    expect(await store.tallyOf(ALICE, GUILD)).toEqual({ here: 0, elsewhere: 0 });
    expect((await find('penguin')).toSorted()).toEqual(['penguin 3000', 'penguin 3001']);
    expect(await find('penguin', [STAFF], ELSEWHERE)).toEqual([]);
    expect(await store.deleteAllOf(ALICE)).toEqual({ removed: 0, complete: true });
  });

  test('never come back once they are removed, also not as a newer version, while new ones are kept', async () => {
    const { store } = memory;
    await store.deleteAllOf(ALICE);

    await store.upsert([...written(1_000, 450), message(1_001, 'edited', { editedAt: 5_000 }), message(4_000, 'new')]);

    expect(await store.tallyOf(ALICE, GUILD)).toEqual({ here: 1, elsewhere: 0 });
    expect((await store.get(id(4_000)))?.content).toBe('new');
  });

  test('are removed a few hundred at a time, and whoever else needs the bot has their turn in between', async () => {
    const { store } = memory;
    let removed = false;
    const left = new Set<number>();

    const removing = store.deleteAllOf(ALICE).then(() => void (removed = true));
    // Somebody who reads again and again, and lets whatever else happens in the process happen in between.
    while (!removed) {
      left.add((await store.tallyOf(ALICE, GUILD)).here);
      await nextTurn();
    }
    await removing;

    expect([...left].slice(0, 2)).toEqual([250, 50]);
  });

  test('stay but for the parts that were done when it is ended early', async () => {
    const { store } = memory;
    const stop = new AbortController();

    const removing = store.deleteAllOf(ALICE, stop.signal);
    await store.get(id(1_000));
    stop.abort();

    const { removed, complete } = await removing;
    expect(complete).toBe(false);
    // The second part may have begun before it was ended.
    expect([200, 400]).toContain(removed);
    expect(await store.deleteAllOf(ALICE, stop.signal)).toEqual({ removed: 0, complete: false });
    expect(await store.tallyOf(ALICE, GUILD)).toEqual({ here: 450 - removed, elsewhere: 3 });
    expect(await store.deleteAllOf(ALICE)).toEqual({ removed: 453 - removed, complete: true });
  });
});

describe('reading messages of several channels', () => {
  const ALICE = '800000000000000001';
  const BOB = '800000000000000002';
  let store: MessageStore;

  const contents = (messages: readonly StoredMessage[]): string[] =>
    messages.map((stored: StoredMessage): string => stored.content);

  /** One to six, in turn in the general and the staff channel; alice wrote the first three and bob the rest. */
  beforeEach(async () => {
    ({ store } = await memoryStore());
    await store.upsert(
      ['one', 'two', 'three', 'four', 'five', 'six'].map((content: string, index: number): StoredMessage =>
        message(index + 1, content, {
          channelId: index % 2 ? STAFF : GENERAL,
          authorId: index < 3 ? ALICE : BOB,
        }),
      ),
    );
  });
  afterEach(() => store.close());

  test('around gives the messages of the same channel on both sides, oldest first', async () => {
    expect(contents(await store.around(id(3), { before: 5, after: 5 }))).toEqual(['one', 'three', 'five']);
    expect(contents(await store.around(id(5), { before: 1, after: 1 }))).toEqual(['three', 'five']);
    expect(contents(await store.around(id(3), { before: 0, after: 1 }))).toEqual(['three', 'five']);
    expect(contents(await store.around(id(3), { before: 0, after: 0 }))).toEqual(['three']);
    expect(await store.around(id(99), { before: 5, after: 5 })).toEqual([]);
  });

  test('since gives the latest messages that are newer, oldest first', async () => {
    const both = [GENERAL, STAFF];
    expect(contents(await store.since({ channelIds: both, afterId: id(2), limit: 10 }))).toEqual([
      'three',
      'four',
      'five',
      'six',
    ]);
    expect(contents(await store.since({ channelIds: both, afterId: id(2), limit: 3 }))).toEqual(['four', 'five', 'six']);
    expect(contents(await store.since({ channelIds: [STAFF], afterId: id(2), limit: 10 }))).toEqual(['four', 'six']);
    expect(await store.since({ channelIds: both, afterId: id(6), limit: 10 })).toEqual([]);
    expect(await store.since({ channelIds: [], afterId: '0', limit: 10 })).toEqual([]);
  });

  test('latestOf gives the last message of someone, or the last before another', async () => {
    const both = [GENERAL, STAFF];
    expect((await store.latestOf({ channelIds: both, authorId: BOB }))?.content).toBe('six');
    expect((await store.latestOf({ channelIds: [GENERAL], authorId: BOB }))?.content).toBe('five');
    expect((await store.latestOf({ channelIds: both, authorId: BOB, beforeId: id(6) }))?.content).toBe('five');
    expect(await store.latestOf({ channelIds: both, authorId: BOB, beforeId: id(4) })).toBeUndefined();
    expect(await store.latestOf({ channelIds: [], authorId: BOB })).toBeUndefined();
  });

  test('list gives the latest that fit every filter, oldest first', async () => {
    const both = [GENERAL, STAFF];
    expect(contents(await store.list({ channelIds: both, limit: 2 }))).toEqual(['five', 'six']);
    expect(contents(await store.list({ channelIds: both, authorIds: [ALICE, BOB], limit: 2 }))).toEqual(['five', 'six']);
    expect(contents(await store.list({ channelIds: both, authorIds: [ALICE], limit: 2 }))).toEqual(['two', 'three']);
    expect(contents(await store.list({ channelIds: both, afterId: id(1), beforeId: id(4), limit: 9 }))).toEqual([
      'two',
      'three',
    ]);
    // A channel named twice is read once.
    expect(contents(await store.list({ channelIds: [GENERAL, GENERAL], limit: 9 }))).toEqual(['one', 'three', 'five']);
    expect(await store.list({ channelIds: both, authorIds: [], limit: 9 })).toEqual([]);
    expect(await store.list({ channelIds: [], limit: 9 })).toEqual([]);
  });

  test('list gives the earliest when they are wanted, and leaves messages out before it counts', async () => {
    const both = [GENERAL, STAFF];
    expect(contents(await store.list({ channelIds: both, afterId: id(2), earliest: true, limit: 2 }))).toEqual([
      'three',
      'four',
    ]);
    expect(contents(await store.list({ channelIds: both, excludeIds: [id(6), id(4)], limit: 2 }))).toEqual([
      'three',
      'five',
    ]);
  });

  test('authorsIn lists each person once with all their names, of those channels alone', async () => {
    await store.upsert([
      message(7, 'seven', { authorId: ALICE, authorName: 'Alicia' }),
      message(8, 'eight', { authorId: BOB, authorName: 'undercover', channelId: STAFF }),
    ]);
    expect(await store.authorsIn([GENERAL])).toEqual([
      { id: ALICE, names: ['Alicia', 'alice'], latestId: id(7) },
      { id: BOB, names: ['alice'], latestId: id(5) },
    ]);
    expect(await store.authorsIn([])).toEqual([]);
  });

  test('ids are compared as numbers, not as text', async () => {
    await store.upsert([message(0, 'an early one', { id: '99' }), message(0, 'a later one', { id: '100' })]);

    expect(contents(await store.list({ channelIds: [GENERAL], beforeId: id(1), limit: 9 }))).toEqual([
      'an early one',
      'a later one',
    ]);
    expect(contents(await store.since({ channelIds: [GENERAL], afterId: '99', limit: 9 }))[0]).toBe('a later one');
    expect(contents(await store.around('99', { before: 5, after: 1 }))).toEqual(['an early one', 'a later one']);
  });
});

describe('ids and times', () => {
  // The example of Discord's documentation.
  const EXAMPLE = '175928847299117063';
  const EXAMPLE_TIME = 1_462_015_105_796;

  test('timeOf reads the time an id was given out at', () => {
    expect(timeOf(EXAMPLE)).toBe(EXAMPLE_TIME);
  });

  test('idAt gives the smallest id of a time', () => {
    const smallest = idAt(EXAMPLE_TIME);
    expect(timeOf(smallest)).toBe(EXAMPLE_TIME);
    expect(timeOf((BigInt(smallest) - 1n).toString())).toBe(EXAMPLE_TIME - 1);
    expect(BigInt(smallest)).toBeLessThanOrEqual(BigInt(EXAMPLE));
  });

  test('idAt gives 0 for a time before Discord had ids', () => {
    expect(idAt(0)).toBe('0');
    expect(idAt(1_420_070_400_000)).toBe('0');
  });
});
