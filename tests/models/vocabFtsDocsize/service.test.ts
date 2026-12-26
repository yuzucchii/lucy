import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import {
  VocabFtsDocsizeNotFoundError,
  VocabFtsDocsizeValidationError,
} from '../../../src/models/vocabFtsDocsize/errors';
import {
  getVocabFtsDocsize,
  getVocabFtsDocsizeCount,
  getVocabFtsDocsizeWithVocab,
  listVocabFtsDocsizes,
  requireVocabFtsDocsize,
} from '../../../src/models/vocabFtsDocsize/service';
import { makeVocab } from '../../factories/vocab';
import { makeVocabFtsDocsize } from '../../factories/vocabFtsDocsize';

describe('vocabFtsDocsize service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    // Indexing a word is what makes FTS5 record its size.
    await database.run(async (db: Prisma.TransactionClient) => {
      await db.vocab.create({ data: { id: 1, word: 'lighthouse' } });
      await db.$executeRaw`INSERT INTO vocab_fts (rowid, word) SELECT id, word FROM vocab`;
    });
  });
  afterEach(() => database.close());

  test('getVocabFtsDocsize reads an entry, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => getVocabFtsDocsize(db, { id: 1 }))).toEqual(makeVocabFtsDocsize());
    expect(await database.run((db: Prisma.TransactionClient) => getVocabFtsDocsize(db, { id: 2 }))).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getVocabFtsDocsize(db, { id: 0 }))).rejects.toThrow(
      VocabFtsDocsizeValidationError,
    );
  });

  test('requireVocabFtsDocsize fails for a missing id', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => requireVocabFtsDocsize(db, { id: 1 }))).toEqual(makeVocabFtsDocsize());
    await expect(database.run((db: Prisma.TransactionClient) => requireVocabFtsDocsize(db, { id: 2 }))).rejects.toThrow(
      VocabFtsDocsizeNotFoundError,
    );
    await expect(database.run((db: Prisma.TransactionClient) => requireVocabFtsDocsize(db, { id: 1.5 }))).rejects.toThrow(
      VocabFtsDocsizeValidationError,
    );
  });

  test('listVocabFtsDocsizes validates the limit', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => listVocabFtsDocsizes(db, { limit: 5 }))).toEqual([makeVocabFtsDocsize()]);
    await expect(database.run((db: Prisma.TransactionClient) => listVocabFtsDocsizes(db, { limit: 0 }))).rejects.toThrow(
      VocabFtsDocsizeValidationError,
    );
  });

  test('getVocabFtsDocsizeWithVocab loads the word, or gives nothing', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => getVocabFtsDocsizeWithVocab(db, { id: 1 }));
    expect(found?.vocab).toEqual({ loaded: true, value: makeVocab() });
    expect(await database.run((db: Prisma.TransactionClient) => getVocabFtsDocsizeWithVocab(db, { id: 2 }))).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getVocabFtsDocsizeWithVocab(db, { id: -1 }))).rejects.toThrow(
      VocabFtsDocsizeValidationError,
    );
  });

  test('getVocabFtsDocsizeCount counts the entries', async () => {
    expect(await database.run(getVocabFtsDocsizeCount)).toBe(1);
  });
});
