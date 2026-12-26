import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { upsertMessages } from '../../../src/models/message/repository';
import {
  findMessageFtsDatas,
  loadMessageFtsDataIndexEntry,
} from '../../../src/models/messageFtsData/repository';
import type { MessageFtsIdx } from '../../../src/models/messageFtsIdx/domain';
import { toMessageFtsIdx } from '../../../src/models/messageFtsIdx/mapper';
import {
  countMessageFtsIdxs,
  findMessageFtsIdxByKey,
  findMessageFtsIdxByPage,
  findMessageFtsIdxs,
  loadMessageFtsIdxPage,
} from '../../../src/models/messageFtsIdx/repository';
import { toMessageFtsIdxPrisma } from '../../../src/models/messageFtsIdx/reverseMapper';
import { makeMessage } from '../../factories/message';
import { makeMessageFtsIdx } from '../../factories/messageFtsIdx';

/** The first page of the first segment. */
const FIRST_PAGE = 137_438_953_473n;

describe('messageFtsIdx repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    // Each insert makes a segment. The first has enough distinct words to span pages, whose entries carry a term.
    const texts = [Array.from({ length: 2_000 }, (_: unknown, i: number) => `word${i}`).join(' '), 'hello'];
    for (const [index, text] of texts.entries()) {
      await database.run((db: Prisma.TransactionClient) =>
        db.messages.create({
          data: {
            id: BigInt(index + 1),
            guild_id: 'g',
            channel_id: 'c',
            author_id: 'a',
            author_name: 'n',
            content: text,
            attachments: '[]',
            extra_text: '',
            search_text: text,
            created_at: 1n,
            edited_at: null,
            bot_exchange: 0,
          },
        }),
      );
    }
  });
  afterEach(() => database.close());

  test('findMessageFtsIdxByKey reads an entry, with an empty term or not, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsIdxByKey(db, 1, new Uint8Array()))).toEqual(makeMessageFtsIdx());
    const [, second] = await database.run((db: Prisma.TransactionClient) => findMessageFtsIdxs(db, 2));
    expect(second?.term.length).toBeGreaterThan(0);
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsIdxByKey(db, 1, second?.term ?? new Uint8Array()))).toEqual(second);
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsIdxByKey(db, 1, new Uint8Array([255])))).toBeUndefined();
  });

  test('findMessageFtsIdxByPage reads the entry of a leaf page, or nothing', async () => {
    const [first, second] = await database.run((db: Prisma.TransactionClient) => findMessageFtsIdxs(db, 2));
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsIdxByPage(db, 1n, 1n))).toEqual(first);
    const page = BigInt(second?.pgno ?? 0) >> 1n;
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsIdxByPage(db, 1n, page))).toEqual(second);
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsIdxByPage(db, 1n, 9_999n))).toBeUndefined();
  });

  test('findMessageFtsIdxs reads by ascending segment and term, up to the limit', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => findMessageFtsIdxs(db, 1_000));
    // Hexadecimal sorts like the bytes, and there are only the segments 1 and 2.
    const keys = found.map(
      (idx: MessageFtsIdx) =>
        `${idx.segid}:${Array.from(idx.term, (byte: number) => byte.toString(16).padStart(2, '0')).join('')}`,
    );
    expect(keys).toEqual([...keys].sort());
    expect(found.at(-1)).toEqual(makeMessageFtsIdx({ segid: 2 }));
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsIdxs(db, 1))).toEqual([makeMessageFtsIdx()]);
  });

  test('loadMessageFtsIdxPage adds the page, or says there is none', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) =>
      loadMessageFtsIdxPage(db, makeMessageFtsIdx()),
    );
    expect(loaded.page.value?.id).toBe(FIRST_PAGE);
    const none = makeMessageFtsIdx({ pgno: null });
    const past = makeMessageFtsIdx({ segid: 99 });
    for (const idx of [none, past]) {
      const without = await database.run((db: Prisma.TransactionClient) => loadMessageFtsIdxPage(db, idx));
      expect(without.page).toEqual({ loaded: true, value: undefined });
    }
  });

  test('countMessageFtsIdxs counts the entries', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => findMessageFtsIdxs(db, 1_000));
    expect(found.length).toBeGreaterThan(2);
    expect(await database.run(countMessageFtsIdxs)).toBe(found.length);
  });

  test('toMessageFtsIdx and toMessageFtsIdxPrisma are inverses', () => {
    const row = { segid: 1n, term: new Uint8Array([48, 97]), pgno: 4n };
    const idx = makeMessageFtsIdx({ term: new Uint8Array([48, 97]), pgno: 4 });
    expect(toMessageFtsIdx(row)).toEqual(idx);
    expect(toMessageFtsIdxPrisma(idx)).toEqual(row);
    expect(toMessageFtsIdx({ ...row, pgno: null })).toEqual({ ...idx, pgno: null });
    expect(toMessageFtsIdxPrisma({ ...idx, pgno: null })).toEqual({ ...row, pgno: null });
  });
});

/** Reads an SQLite varint: groups of seven bits, the highest first; a set high bit says another byte follows. */
function readVarint(block: Uint8Array, start: number): { value: number; end: number } {
  let value = 0;
  let end = start;
  let byte = 0;
  do {
    byte = block[end] ?? 0;
    value = value * 128 + (byte % 128);
    end += 1;
  } while (byte >= 128);
  return { value, end };
}

/** The size of a leaf page without its footer, which lists where its terms start. */
function leafSize(block: Uint8Array): number {
  return new DataView(block.buffer, block.byteOffset, block.byteLength).getUint16(2);
}

/** The first term that starts on a leaf page. It is stored whole. */
function firstTerm(block: Uint8Array): Uint8Array {
  const offset = readVarint(block, leafSize(block));
  const length = readVarint(block, offset.value);
  return block.slice(length.end, length.end + length.value);
}

describe('messageFtsIdx and messageFtsData in an index with long segments', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    // Each statement makes a segment. A word that every message has gets a doclist long enough for its own index.
    for (const [start, count] of [
      [0, 10_000],
      [10_000, 2_000],
    ] as const) {
      const messages = Array.from({ length: count }, (_: unknown, i: number) =>
        makeMessage({ id: String(1_100_000_000_000_000_000n + BigInt(start + i)), searchText: `common w${start + i}` }),
      );
      await database.run((db: Prisma.TransactionClient) => upsertMessages(db, messages));
    }
  });
  afterEach(() => database.close());

  test('loadMessageFtsIdxPage and loadMessageFtsDataIndexEntry agree with what FTS5 wrote', async () => {
    const entries = await database.run((db: Prisma.TransactionClient) => findMessageFtsIdxs(db, 100_000));
    const blocks = await database.run((db: Prisma.TransactionClient) => findMessageFtsDatas(db, 100_000));
    // The index has what the test is about: two segments, later pages, and a doclist index.
    expect(new Set(entries.map((idx: MessageFtsIdx) => idx.segid)).size).toBeGreaterThanOrEqual(2);
    expect(entries.some((idx: MessageFtsIdx) => (idx.pgno ?? 0) >> 1 > 2)).toBe(true);
    expect(entries.some((idx: MessageFtsIdx) => (idx.pgno ?? 0) % 2 === 1)).toBe(true);

    for (const idx of entries) {
      const { page } = await database.run((db: Prisma.TransactionClient) => loadMessageFtsIdxPage(db, idx));
      const block = page.value?.block;
      if (!page.value || !block) throw new Error(`no page for ${idx.segid}/${idx.pgno}`);
      // The entry's term is the start of the first term on its page.
      expect(firstTerm(block).slice(0, idx.term.length)).toEqual(idx.term);
      const data = page.value;
      const back = await database.run((db: Prisma.TransactionClient) => loadMessageFtsDataIndexEntry(db, data));
      expect(back.indexEntry.value).toEqual(idx);
    }

    let pointedAt = 0;
    let doclistIndexPages = 0;
    for (const data of blocks) {
      const { indexEntry } = await database.run((db: Prisma.TransactionClient) =>
        loadMessageFtsDataIndexEntry(db, data),
      );
      const isSegmentPage = data.id >> 37n > 0n;
      const isDoclistIndexPage = (data.id >> 36n) % 2n === 1n;
      if (isDoclistIndexPage) doclistIndexPages += 1;
      const block = data.block ?? new Uint8Array();
      // A leaf page has an entry exactly when a term starts on it. Nothing else has one.
      const startsATerm = isSegmentPage && !isDoclistIndexPage && block.length > leafSize(block);
      expect(indexEntry.value !== undefined).toBe(startsATerm);
      if (indexEntry.value) pointedAt += 1;
    }
    expect(doclistIndexPages).toBeGreaterThan(0);
    expect(pointedAt).toBe(entries.length);
  });
});
