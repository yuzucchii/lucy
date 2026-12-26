import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { VocabFtsData } from '../../../src/models/vocabFtsData/domain';
import { toVocabFtsData } from '../../../src/models/vocabFtsData/mapper';
import {
  countVocabFtsDatas,
  findVocabFtsDataById,
  findVocabFtsDatas,
  loadVocabFtsDataIndexEntry,
} from '../../../src/models/vocabFtsData/repository';
import { toVocabFtsDataPrisma } from '../../../src/models/vocabFtsData/reverseMapper';
import type { VocabFtsIdx } from '../../../src/models/vocabFtsIdx/domain';
import { findVocabFtsIdxs, loadVocabFtsIdxPage } from '../../../src/models/vocabFtsIdx/repository';
import { makeVocabFtsData } from '../../factories/vocabFtsData';
import { makeVocabFtsIdx } from '../../factories/vocabFtsIdx';

/** The first page of the first segment. */
const FIRST_PAGE = 137_438_953_473n;

describe('vocabFtsData repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      await db.vocab.create({ data: { id: 1, word: 'hello' } });
      await db.$executeRaw`INSERT INTO vocab_fts (rowid, word) VALUES (1, 'hello')`;
    });
  });
  afterEach(() => database.close());

  test('findVocabFtsDataById reads a block, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsDataById(db, 1n))).toEqual(makeVocabFtsData());
    const page = await database.run((db: Prisma.TransactionClient) => findVocabFtsDataById(db, FIRST_PAGE));
    expect(page?.id).toBe(FIRST_PAGE);
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsDataById(db, 99n))).toBeUndefined();
  });

  test('findVocabFtsDatas reads by ascending id, up to the limit', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => findVocabFtsDatas(db, 10));
    expect(found.map((data: VocabFtsData) => data.id)).toEqual([1n, 10n, FIRST_PAGE]);
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsDatas(db, 1))).toEqual([makeVocabFtsData()]);
  });

  test('countVocabFtsDatas counts the blocks', async () => {
    expect(await database.run(countVocabFtsDatas)).toBe(3);
  });

  test('loadVocabFtsDataIndexEntry adds the entry of a first page, and none to other blocks', async () => {
    const page = await database.run((db: Prisma.TransactionClient) =>
      loadVocabFtsDataIndexEntry(db, makeVocabFtsData({ id: FIRST_PAGE })),
    );
    expect(page.indexEntry).toEqual({ loaded: true, value: makeVocabFtsIdx() });
    // The averages block, and a doclist-index page of the same segment and page number.
    for (const id of [1n, FIRST_PAGE + (1n << 36n)]) {
      const other = await database.run((db: Prisma.TransactionClient) =>
        loadVocabFtsDataIndexEntry(db, makeVocabFtsData({ id })),
      );
      expect(other.indexEntry).toEqual({ loaded: true, value: undefined });
    }
  });

  test('loadVocabFtsDataIndexEntry and loadVocabFtsIdxPage agree over segments of many pages', async () => {
    // Enough words sharing trigrams that doclists run over several pages and get a doclist index.
    await database.run(async (db: Prisma.TransactionClient) => {
      const words = Array.from({ length: 8_000 }, (_: unknown, i: number) => ({ id: i + 2, word: `word${i}` }));
      await db.vocab.createMany({ data: words });
      await db.$executeRaw`INSERT INTO vocab_fts (rowid, word) SELECT id, word FROM vocab WHERE id > 1`;
    });
    const entries = await database.run((db: Prisma.TransactionClient) => findVocabFtsIdxs(db, 10_000));
    const blocks = await database.run((db: Prisma.TransactionClient) => findVocabFtsDatas(db, 10_000));
    expect(entries.length).toBeGreaterThan(10);

    // Every entry has its page, and that page leads back to it.
    for (const entry of entries) {
      const loaded = await database.run((db: Prisma.TransactionClient) => loadVocabFtsIdxPage(db, entry));
      const page = loaded.page.value;
      expect(page).toBeDefined();
      if (!page) continue;
      const back = await database.run((db: Prisma.TransactionClient) => loadVocabFtsDataIndexEntry(db, page));
      expect(back.indexEntry.value).toEqual(entry);
    }

    // Every block with an entry is the page of that entry, and there are as many as there are entries.
    const without: bigint[] = [];
    for (const block of blocks) {
      const loaded = await database.run((db: Prisma.TransactionClient) => loadVocabFtsDataIndexEntry(db, block));
      const entry: VocabFtsIdx | undefined = loaded.indexEntry.value;
      if (!entry) {
        without.push(block.id);
        continue;
      }
      const back = await database.run((db: Prisma.TransactionClient) => loadVocabFtsIdxPage(db, entry));
      expect(back.page.value?.id).toBe(block.id);
    }
    expect(blocks.length - without.length).toBe(entries.length);
    // Among those without are the averages, the structure, doclist-index pages and leaves that start no term.
    expect(without).toEqual(expect.arrayContaining([1n, 10n]));
    const isDoclistIndex = (id: bigint): boolean => (id & (1n << 36n)) !== 0n;
    expect(without.some(isDoclistIndex)).toBe(true);
    expect(without.some((id: bigint): boolean => id > 10n && !isDoclistIndex(id))).toBe(true);
  });

  test('toVocabFtsData and toVocabFtsDataPrisma are inverses', () => {
    const row = { id: 1n, block: new Uint8Array([1, 3]) };
    expect(toVocabFtsData(row)).toEqual(makeVocabFtsData());
    expect(toVocabFtsDataPrisma(makeVocabFtsData())).toEqual(row);
    expect(toVocabFtsData({ id: 1n, block: null })).toEqual(makeVocabFtsData({ block: null }));
    expect(toVocabFtsDataPrisma(makeVocabFtsData({ block: null }))).toEqual({ id: 1n, block: null });
  });
});
