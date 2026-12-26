import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { VocabDeleteNotFoundError, VocabDeleteValidationError } from '../../../src/models/vocabDelete/errors';
import {
  addVocabDeletes,
  getVocabDeleteCount,
  getVocabDeletesByVariants,
  getVocabDeleteWithWord,
  requireVocabDelete,
} from '../../../src/models/vocabDelete/service';
import { makeVocab } from '../../factories/vocab';
import { makeVocabDelete } from '../../factories/vocabDelete';

describe('vocabDelete service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      await db.vocab.create({ data: { id: 1, word: 'lighthouse' } });
      await addVocabDeletes(db, { entries: [{ variant: 'ighthouse', wordId: 1 }] });
    });
  });
  afterEach(() => database.close());

  test('addVocabDeletes adds new entries and refuses an empty variant', async () => {
    const entries = [
      { variant: 'ighthouse', wordId: 1 },
      { variant: 'lghthouse', wordId: 1 },
    ];
    expect(await database.run((db: Prisma.TransactionClient) => addVocabDeletes(db, { entries }))).toBe(1);
    await expect(
      database.run((db: Prisma.TransactionClient) => addVocabDeletes(db, { entries: [{ variant: '', wordId: 1 }] })),
    ).rejects.toThrow(VocabDeleteValidationError);
  });

  test('getVocabDeletesByVariants returns entries with their words', async () => {
    const found = await database.run((db: Prisma.TransactionClient) =>
      getVocabDeletesByVariants(db, { variants: ['ighthouse'], limit: 5 }),
    );
    expect(found).toEqual([makeVocabDelete({ word: { loaded: true, value: makeVocab() } })]);
    await expect(
      database.run((db: Prisma.TransactionClient) =>
        getVocabDeletesByVariants(db, { variants: ['ighthouse'], limit: 0 }),
      ),
    ).rejects.toThrow(VocabDeleteValidationError);
  });

  test('requireVocabDelete fails for a missing entry', async () => {
    const found = await database.run((db: Prisma.TransactionClient) =>
      requireVocabDelete(db, { variant: 'ighthouse', wordId: 1 }),
    );
    expect(found).toEqual(makeVocabDelete());
    await expect(
      database.run((db: Prisma.TransactionClient) => requireVocabDelete(db, { variant: 'x', wordId: 1 })),
    ).rejects.toThrow(VocabDeleteNotFoundError);
    await expect(
      database.run((db: Prisma.TransactionClient) => requireVocabDelete(db, { variant: 'x', wordId: 0 })),
    ).rejects.toThrow(VocabDeleteValidationError);
  });

  test('getVocabDeleteWithWord loads the word, or gives nothing', async () => {
    const found = await database.run((db: Prisma.TransactionClient) =>
      getVocabDeleteWithWord(db, { variant: 'ighthouse', wordId: 1 }),
    );
    expect(found?.word).toEqual({ loaded: true, value: makeVocab() });
    expect(
      await database.run((db: Prisma.TransactionClient) => getVocabDeleteWithWord(db, { variant: 'x', wordId: 1 })),
    ).toBeUndefined();
    await expect(
      database.run((db: Prisma.TransactionClient) => getVocabDeleteWithWord(db, { variant: '', wordId: 1 })),
    ).rejects.toThrow(VocabDeleteValidationError);
  });

  test('getVocabDeleteCount counts the entries', async () => {
    expect(await database.run(getVocabDeleteCount)).toBe(1);
  });
});
