import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { VocabFtsDataNotFoundError, VocabFtsDataValidationError } from '../../../src/models/vocabFtsData/errors';
import {
  getVocabFtsData,
  getVocabFtsDataCount,
  getVocabFtsDataWithIndexEntry,
  listVocabFtsDatas,
  requireVocabFtsData,
} from '../../../src/models/vocabFtsData/service';
import { makeVocabFtsData } from '../../factories/vocabFtsData';

describe('vocabFtsData service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      await db.vocab.create({ data: { id: 1, word: 'hello' } });
      await db.$executeRaw`INSERT INTO vocab_fts (rowid, word) VALUES (1, 'hello')`;
    });
  });
  afterEach(() => database.close());

  test('getVocabFtsData reads a block, or nothing, and refuses a negative id', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => getVocabFtsData(db, { id: 1n }))).toEqual(makeVocabFtsData());
    expect(await database.run((db: Prisma.TransactionClient) => getVocabFtsData(db, { id: 99n }))).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getVocabFtsData(db, { id: -1n }))).rejects.toThrow(VocabFtsDataValidationError);
  });

  test('requireVocabFtsData fails for a missing id', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => requireVocabFtsData(db, { id: 1n }))).toEqual(makeVocabFtsData());
    await expect(database.run((db: Prisma.TransactionClient) => requireVocabFtsData(db, { id: 99n }))).rejects.toThrow(VocabFtsDataNotFoundError);
    await expect(database.run((db: Prisma.TransactionClient) => requireVocabFtsData(db, { id: 0n }))).rejects.toThrow(VocabFtsDataValidationError);
  });

  test('listVocabFtsDatas validates the limit', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => listVocabFtsDatas(db, { limit: 1 }))).toEqual([makeVocabFtsData()]);
    await expect(database.run((db: Prisma.TransactionClient) => listVocabFtsDatas(db, { limit: 0 }))).rejects.toThrow(VocabFtsDataValidationError);
  });

  test('getVocabFtsDataWithIndexEntry loads the entry, or gives nothing', async () => {
    const page = await database.run((db: Prisma.TransactionClient) =>
      getVocabFtsDataWithIndexEntry(db, { id: 137_438_953_473n }),
    );
    expect(page?.indexEntry.value).toMatchObject({ segid: 1, pgno: 2 });
    const averages = await database.run((db: Prisma.TransactionClient) =>
      getVocabFtsDataWithIndexEntry(db, { id: 1n }),
    );
    expect(averages?.indexEntry).toEqual({ loaded: true, value: undefined });
    expect(
      await database.run((db: Prisma.TransactionClient) => getVocabFtsDataWithIndexEntry(db, { id: 99n })),
    ).toBeUndefined();
    await expect(
      database.run((db: Prisma.TransactionClient) => getVocabFtsDataWithIndexEntry(db, { id: -1n })),
    ).rejects.toThrow(VocabFtsDataValidationError);
  });

  test('getVocabFtsDataCount counts the blocks', async () => {
    expect(await database.run(getVocabFtsDataCount)).toBe(3);
  });
});
