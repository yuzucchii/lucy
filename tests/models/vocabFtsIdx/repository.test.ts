import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { VocabFtsIdx } from '../../../src/models/vocabFtsIdx/domain';
import { toVocabFtsIdx } from '../../../src/models/vocabFtsIdx/mapper';
import {
  countVocabFtsIdxs,
  findVocabFtsIdxByKey,
  findVocabFtsIdxByPage,
  findVocabFtsIdxs,
  loadVocabFtsIdxPage,
} from '../../../src/models/vocabFtsIdx/repository';
import { toVocabFtsIdxPrisma } from '../../../src/models/vocabFtsIdx/reverseMapper';
import { makeVocabFtsIdx } from '../../factories/vocabFtsIdx';

/** The first page of the first segment. */
const FIRST_PAGE = 137_438_953_473n;

describe('vocabFtsIdx repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    // Each insert makes a segment. The first has enough distinct trigrams to span pages, whose entries carry a term.
    const words = Array.from({ length: 2_000 }, (_: unknown, i: number) => ({ id: i + 1, word: `word${i}` }));
    await database.run(async (db: Prisma.TransactionClient) => {
      await db.vocab.createMany({ data: words });
      await db.$executeRaw`INSERT INTO vocab_fts (rowid, word) SELECT id, word FROM vocab`;
      await db.vocab.create({ data: { id: 2_001, word: 'hello' } });
      await db.$executeRaw`INSERT INTO vocab_fts (rowid, word) VALUES (2001, 'hello')`;
    });
  });
  afterEach(() => database.close());

  test('findVocabFtsIdxByKey reads an entry, with an empty term or not, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsIdxByKey(db, 1, new Uint8Array()))).toEqual(makeVocabFtsIdx());
    const [, second] = await database.run((db: Prisma.TransactionClient) => findVocabFtsIdxs(db, 2));
    expect(second?.term.length).toBeGreaterThan(0);
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsIdxByKey(db, 1, second?.term ?? new Uint8Array()))).toEqual(second);
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsIdxByKey(db, 1, new Uint8Array([255])))).toBeUndefined();
  });

  test('findVocabFtsIdxs reads by ascending segment and term, up to the limit', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => findVocabFtsIdxs(db, 1_000));
    // Hexadecimal sorts like the bytes, and there are only the segments 1 and 2.
    const keys = found.map(
      (idx: VocabFtsIdx) =>
        `${idx.segid}:${Array.from(idx.term, (byte: number) => byte.toString(16).padStart(2, '0')).join('')}`,
    );
    expect(keys).toEqual([...keys].sort());
    expect(found.at(-1)).toEqual(makeVocabFtsIdx({ segid: 2 }));
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsIdxs(db, 1))).toEqual([makeVocabFtsIdx()]);
  });

  test('countVocabFtsIdxs counts the entries', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => findVocabFtsIdxs(db, 1_000));
    expect(found.length).toBeGreaterThan(2);
    expect(await database.run(countVocabFtsIdxs)).toBe(found.length);
  });

  test('findVocabFtsIdxByPage reads the entry of a leaf page, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsIdxByPage(db, 1, 1))).toEqual(
      makeVocabFtsIdx(),
    );
    const [, second] = await database.run((db: Prisma.TransactionClient) => findVocabFtsIdxs(db, 2));
    const page = Math.floor((second?.pgno ?? 0) / 2);
    expect(page).toBeGreaterThan(1);
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsIdxByPage(db, 1, page))).toEqual(second);
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsIdxByPage(db, 1, 9_999))).toBeUndefined();
  });

  test('loadVocabFtsIdxPage adds the page of every entry, and none without a page number', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => findVocabFtsIdxs(db, 1_000));
    for (const idx of found) {
      const loaded = await database.run((db: Prisma.TransactionClient) => loadVocabFtsIdxPage(db, idx));
      const expected = (BigInt(idx.segid) << 37n) + (BigInt(idx.pgno ?? 0) >> 1n);
      expect(loaded.page.value?.id).toBe(expected);
    }
    const first = await database.run((db: Prisma.TransactionClient) => loadVocabFtsIdxPage(db, makeVocabFtsIdx()));
    expect(first.page.value?.id).toBe(FIRST_PAGE);
    expect(first.page.value?.block).toBeInstanceOf(Uint8Array);
    const none = await database.run((db: Prisma.TransactionClient) =>
      loadVocabFtsIdxPage(db, makeVocabFtsIdx({ pgno: null })),
    );
    expect(none.page).toEqual({ loaded: true, value: undefined });
  });

  test('loadVocabFtsIdxPage finds no page for an entry that a merge in progress has left behind', async () => {
    // Two segments of one size, then a few pages of merging them: a maintenance command of FTS5, run by no code
    // of the models.
    await database.run(async (db: Prisma.TransactionClient) => {
      const words = Array.from({ length: 2_000 }, (_: unknown, i: number) => ({ id: 3_000 + i, word: `word${i}x` }));
      await db.vocab.createMany({ data: words });
      await db.$executeRaw`INSERT INTO vocab_fts (rowid, word) SELECT id, word FROM vocab WHERE id >= 3000`;
      await db.$executeRaw`INSERT INTO vocab_fts (vocab_fts, rank) VALUES ('merge', -4)`;
    });
    const found = await database.run((db: Prisma.TransactionClient) => findVocabFtsIdxs(db, 1_000));
    const removed: VocabFtsIdx[] = [];
    for (const idx of found) {
      const loaded = await database.run((db: Prisma.TransactionClient) => loadVocabFtsIdxPage(db, idx));
      if (!loaded.page.value) removed.push(idx);
    }
    expect(removed.length).toBeGreaterThan(0);
    expect(removed.length).toBeLessThan(found.length);
  });

  test('toVocabFtsIdx and toVocabFtsIdxPrisma are inverses', () => {
    const row = { segid: 1n, term: new Uint8Array([48, 97]), pgno: 4n };
    const idx = makeVocabFtsIdx({ term: new Uint8Array([48, 97]), pgno: 4 });
    expect(toVocabFtsIdx(row)).toEqual(idx);
    expect(toVocabFtsIdxPrisma(idx)).toEqual(row);
    expect(toVocabFtsIdx({ ...row, pgno: null })).toEqual({ ...idx, pgno: null });
    expect(toVocabFtsIdxPrisma({ ...idx, pgno: null })).toEqual({ ...row, pgno: null });
  });
});
