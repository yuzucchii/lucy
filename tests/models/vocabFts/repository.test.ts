import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { VocabFtsDataError } from '../../../src/models/vocabFts/errors';
import { toVocabFts } from '../../../src/models/vocabFts/mapper';
import {
  countVocabFts,
  findVocabFtsByRowid,
  insertVocabFts,
  loadVocabFtsVocab,
  matchVocabFts,
} from '../../../src/models/vocabFts/repository';
import { toVocabFtsPrisma } from '../../../src/models/vocabFts/reverseMapper';
import { makeVocab } from '../../factories/vocab';
import { makeVocabFts } from '../../factories/vocabFts';

describe('vocabFts repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      await db.vocab.create({ data: { id: 1, word: 'lighthouse' } });
      await db.vocab.create({ data: { id: 2, word: 'harbour' } });
      await insertVocabFts(db, [makeVocabFts(), makeVocabFts({ rowid: 2, word: 'harbour' })]);
    });
  });
  afterEach(() => database.close());

  test('toVocabFts maps a row and refuses one without a word', () => {
    expect(toVocabFts({ rowid: 1n, word: 'lighthouse' })).toEqual(makeVocabFts());
    expect(() => toVocabFts({ rowid: 1n, word: null })).toThrow(VocabFtsDataError);
  });

  test('toVocabFtsPrisma leaves the relation out', () => {
    const loaded = makeVocabFts({ vocab: { loaded: true, value: makeVocab() } });
    expect(toVocabFtsPrisma(loaded)).toEqual({ rowid: 1n, word: 'lighthouse' });
  });

  test('insertVocabFts makes words findable by their trigrams', async () => {
    await database.run((db: Prisma.TransactionClient) => db.vocab.create({ data: { id: 3, word: 'buoyant' } }));
    expect(await database.run((db: Prisma.TransactionClient) => matchVocabFts(db, '"oya"', 10))).toEqual([]);
    expect(await database.run((db: Prisma.TransactionClient) => insertVocabFts(db, [makeVocabFts({ rowid: 3, word: 'buoyant' })]))).toBe(1);
    expect(await database.run((db: Prisma.TransactionClient) => matchVocabFts(db, '"oya"', 10))).toEqual([
      makeVocabFts({ rowid: 3, word: 'buoyant' }),
    ]);
    expect(await database.run((db: Prisma.TransactionClient) => insertVocabFts(db, []))).toBe(0);
  });

  test('matchVocabFts returns the matches up to the limit', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => matchVocabFts(db, '"igh"', 10))).toEqual([makeVocabFts()]);
    expect(await database.run((db: Prisma.TransactionClient) => matchVocabFts(db, '"igh" OR "arb"', 1))).toHaveLength(1);
  });

  test('findVocabFtsByRowid reads an entry, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsByRowid(db, 1))).toEqual(makeVocabFts());
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsByRowid(db, 99))).toBeUndefined();
  });

  test('countVocabFts counts the entries', async () => {
    expect(await database.run(countVocabFts)).toBe(2);
  });

  test('loadVocabFtsVocab adds the word, if there is one', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => loadVocabFtsVocab(db, makeVocabFts()));
    expect(loaded.vocab).toEqual({ loaded: true, value: makeVocab() });
    const orphan = await database.run((db: Prisma.TransactionClient) => loadVocabFtsVocab(db, makeVocabFts({ rowid: 99 })));
    expect(orphan.vocab).toEqual({ loaded: true, value: undefined });
  });
});
