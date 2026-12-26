import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { toVocabDelete } from '../../../src/models/vocabDelete/mapper';
import {
  countVocabDeletes,
  findVocabDelete,
  findVocabDeletesWithWordByVariants,
  insertVocabDeletes,
  loadVocabDeleteWord,
} from '../../../src/models/vocabDelete/repository';
import { toVocabDeletePrisma } from '../../../src/models/vocabDelete/reverseMapper';
import { makeVocab } from '../../factories/vocab';
import { makeVocabDelete } from '../../factories/vocabDelete';

describe('vocabDelete repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      await db.vocab.create({ data: { id: 1, word: 'lighthouse' } });
      await db.vocab.create({ data: { id: 2, word: 'light' } });
      await insertVocabDeletes(db, [makeVocabDelete(), makeVocabDelete({ variant: 'ight', wordId: 2 })]);
    });
  });
  afterEach(() => database.close());

  test('toVocabDelete maps a row', () => {
    expect(toVocabDelete({ variant: 'ighthouse', word_id: 1 })).toEqual(makeVocabDelete());
  });

  test('toVocabDeletePrisma leaves the relation out', () => {
    const loaded = makeVocabDelete({ word: { loaded: true, value: makeVocab() } });
    expect(toVocabDeletePrisma(loaded)).toEqual({ variant: 'ighthouse', word_id: 1 });
  });

  test('findVocabDelete reads an entry, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findVocabDelete(db, 'ighthouse', 1))).toEqual(
      makeVocabDelete(),
    );
    expect(await database.run((db: Prisma.TransactionClient) => findVocabDelete(db, 'ighthouse', 2))).toBeUndefined();
  });

  test('insertVocabDeletes skips stored entries and repeats', async () => {
    const entry = makeVocabDelete({ variant: 'ligt', wordId: 2 });
    expect(
      await database.run((db: Prisma.TransactionClient) => insertVocabDeletes(db, [makeVocabDelete(), entry, entry])),
    ).toBe(1);
    expect(await database.run((db: Prisma.TransactionClient) => insertVocabDeletes(db, []))).toBe(0);
    expect(await database.run(countVocabDeletes)).toBe(3);
  });

  test('findVocabDeletesWithWordByVariants joins the words, up to the limit', async () => {
    const found = await database.run((db: Prisma.TransactionClient) =>
      findVocabDeletesWithWordByVariants(db, ['ight', 'nothing'], 10),
    );
    expect(found).toEqual([
      makeVocabDelete({
        variant: 'ight',
        wordId: 2,
        word: { loaded: true, value: makeVocab({ id: 2, word: 'light' }) },
      }),
    ]);
    const limited = await database.run((db: Prisma.TransactionClient) =>
      findVocabDeletesWithWordByVariants(db, ['ight', 'ighthouse'], 1),
    );
    expect(limited).toHaveLength(1);
  });

  test('countVocabDeletes counts the entries', async () => {
    expect(await database.run(countVocabDeletes)).toBe(2);
  });

  test('loadVocabDeleteWord adds the word, if there is one', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => loadVocabDeleteWord(db, makeVocabDelete()));
    expect(loaded.word).toEqual({ loaded: true, value: makeVocab() });
    const orphan = await database.run((db: Prisma.TransactionClient) =>
      loadVocabDeleteWord(db, makeVocabDelete({ wordId: 99 })),
    );
    expect(orphan.word).toEqual({ loaded: true, value: undefined });
  });
});
