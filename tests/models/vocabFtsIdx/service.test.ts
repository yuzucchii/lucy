import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { VocabFtsIdxNotFoundError, VocabFtsIdxValidationError } from '../../../src/models/vocabFtsIdx/errors';
import {
  getVocabFtsIdx,
  getVocabFtsIdxCount,
  getVocabFtsIdxWithPage,
  listVocabFtsIdxs,
  requireVocabFtsIdx,
} from '../../../src/models/vocabFtsIdx/service';
import { makeVocabFtsIdx } from '../../factories/vocabFtsIdx';

const FIRST = { segid: 1, term: new Uint8Array() };
const MISSING = { segid: 99, term: new Uint8Array() };

describe('vocabFtsIdx service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      await db.vocab.create({ data: { id: 1, word: 'hello' } });
      await db.$executeRaw`INSERT INTO vocab_fts (rowid, word) VALUES (1, 'hello')`;
    });
  });
  afterEach(() => database.close());

  test('getVocabFtsIdx reads an entry, or nothing, and refuses a segment of zero', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => getVocabFtsIdx(db, FIRST))).toEqual(makeVocabFtsIdx());
    expect(await database.run((db: Prisma.TransactionClient) => getVocabFtsIdx(db, MISSING))).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getVocabFtsIdx(db, { ...FIRST, segid: 0 }))).rejects.toThrow(
      VocabFtsIdxValidationError,
    );
  });

  test('requireVocabFtsIdx fails for a missing key', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => requireVocabFtsIdx(db, FIRST))).toEqual(makeVocabFtsIdx());
    await expect(database.run((db: Prisma.TransactionClient) => requireVocabFtsIdx(db, MISSING))).rejects.toThrow(VocabFtsIdxNotFoundError);
    await expect(database.run((db: Prisma.TransactionClient) => requireVocabFtsIdx(db, { ...FIRST, segid: 1.5 }))).rejects.toThrow(
      VocabFtsIdxValidationError,
    );
  });

  test('listVocabFtsIdxs validates the limit', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => listVocabFtsIdxs(db, { limit: 5 }))).toEqual([makeVocabFtsIdx()]);
    await expect(database.run((db: Prisma.TransactionClient) => listVocabFtsIdxs(db, { limit: 0 }))).rejects.toThrow(VocabFtsIdxValidationError);
  });

  test('getVocabFtsIdxWithPage loads the page, or gives nothing', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => getVocabFtsIdxWithPage(db, FIRST));
    expect(found?.page.value?.id).toBe(137_438_953_473n);
    expect(await database.run((db: Prisma.TransactionClient) => getVocabFtsIdxWithPage(db, MISSING))).toBeUndefined();
    await expect(
      database.run((db: Prisma.TransactionClient) => getVocabFtsIdxWithPage(db, { ...FIRST, segid: 0 })),
    ).rejects.toThrow(VocabFtsIdxValidationError);
  });

  test('getVocabFtsIdxCount counts the entries', async () => {
    expect(await database.run(getVocabFtsIdxCount)).toBe(1);
  });
});
