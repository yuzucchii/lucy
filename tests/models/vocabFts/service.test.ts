import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { VocabFtsNotFoundError, VocabFtsValidationError } from '../../../src/models/vocabFts/errors';
import {
  getVocabFtsCount,
  getVocabFtsWithVocab,
  indexVocabWords,
  requireVocabFts,
  searchVocabFts,
} from '../../../src/models/vocabFts/service';
import { makeVocab } from '../../factories/vocab';
import { makeVocabFts } from '../../factories/vocabFts';

describe('vocabFts service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      await db.vocab.create({ data: { id: 1, word: 'lighthouse' } });
      await indexVocabWords(db, { words: [{ id: 1, word: 'lighthouse' }] });
    });
  });
  afterEach(() => database.close());

  test('indexVocabWords indexes words and refuses an empty one', async () => {
    await database.run((db: Prisma.TransactionClient) => db.vocab.create({ data: { id: 2, word: 'harbour' } }));
    expect(await database.run((db: Prisma.TransactionClient) => indexVocabWords(db, { words: [{ id: 2, word: 'harbour' }] }))).toBe(1);
    expect(await database.run((db: Prisma.TransactionClient) => searchVocabFts(db, { match: '"arb"', limit: 5 }))).toHaveLength(1);
    await expect(database.run((db: Prisma.TransactionClient) => indexVocabWords(db, { words: [{ id: 3, word: '' }] }))).rejects.toThrow(
      VocabFtsValidationError,
    );
  });

  test('searchVocabFts finds words and validates the limit', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => searchVocabFts(db, { match: '"hou"', limit: 5 }))).toEqual([makeVocabFts()]);
    await expect(database.run((db: Prisma.TransactionClient) => searchVocabFts(db, { match: '"hou"', limit: 0 }))).rejects.toThrow(
      VocabFtsValidationError,
    );
  });

  test('requireVocabFts fails for a missing rowid', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => requireVocabFts(db, { rowid: 1 }))).toEqual(makeVocabFts());
    await expect(database.run((db: Prisma.TransactionClient) => requireVocabFts(db, { rowid: 2 }))).rejects.toThrow(VocabFtsNotFoundError);
    await expect(database.run((db: Prisma.TransactionClient) => requireVocabFts(db, { rowid: -1 }))).rejects.toThrow(VocabFtsValidationError);
  });

  test('getVocabFtsWithVocab loads the word, or gives nothing', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => getVocabFtsWithVocab(db, { rowid: 1 }));
    expect(found?.vocab).toEqual({ loaded: true, value: makeVocab() });
    expect(await database.run((db: Prisma.TransactionClient) => getVocabFtsWithVocab(db, { rowid: 2 }))).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getVocabFtsWithVocab(db, { rowid: 0 }))).rejects.toThrow(VocabFtsValidationError);
  });

  test('getVocabFtsCount counts the entries', async () => {
    expect(await database.run(getVocabFtsCount)).toBe(1);
  });
});
