import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { Vocab } from '../../../src/models/vocab/domain';
import { VocabNotFoundError, VocabValidationError } from '../../../src/models/vocab/errors';
import {
  getVocabByPrefix,
  getVocabByWords,
  getVocabCount,
  getVocabWithDocsize,
  getVocabWithFts,
  learnVocab,
  requireVocab,
  requireVocabWithDeletes,
} from '../../../src/models/vocab/service';
import { makeVocab } from '../../factories/vocab';
import { makeVocabFts } from '../../factories/vocabFts';
import { makeVocabFtsDocsize } from '../../factories/vocabFtsDocsize';

describe('vocab service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => learnVocab(db, { words: ['lighthouse'] }));
  });
  afterEach(() => database.close());

  test('learnVocab adds new words and refuses an empty one', async () => {
    const added = await database.run((db: Prisma.TransactionClient) =>
      learnVocab(db, { words: ['lighthouse', 'buoy'] }),
    );
    expect(added.map((vocab: Vocab) => vocab.word)).toEqual(['buoy']);
    await expect(database.run((db: Prisma.TransactionClient) => learnVocab(db, { words: [''] }))).rejects.toThrow(
      VocabValidationError,
    );
  });

  test('getVocabByWords returns the known ones', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => getVocabByWords(db, { words: ['lighthouse', 'x'] })),
    ).toEqual([makeVocab()]);
    await expect(database.run((db: Prisma.TransactionClient) => getVocabByWords(db, { words: [''] }))).rejects.toThrow(
      VocabValidationError,
    );
  });

  test('getVocabByPrefix validates the limit', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => getVocabByPrefix(db, { prefix: 'light', limit: 5 })),
    ).toEqual([makeVocab()]);
    await expect(
      database.run((db: Prisma.TransactionClient) => getVocabByPrefix(db, { prefix: 'light', limit: 0 })),
    ).rejects.toThrow(VocabValidationError);
  });

  test('requireVocab fails for a missing id', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => requireVocab(db, { id: 1 }))).toEqual(makeVocab());
    await expect(database.run((db: Prisma.TransactionClient) => requireVocab(db, { id: 2 }))).rejects.toThrow(
      VocabNotFoundError,
    );
    await expect(database.run((db: Prisma.TransactionClient) => requireVocab(db, { id: -1 }))).rejects.toThrow(
      VocabValidationError,
    );
  });

  test('requireVocabWithDeletes loads the variants', async () => {
    const vocab = await database.run((db: Prisma.TransactionClient) => requireVocabWithDeletes(db, { id: 1 }));
    expect(vocab.deletes).toEqual({ loaded: true, value: [] });
  });

  test('getVocabWithFts loads the entry, or gives nothing', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => getVocabWithFts(db, { id: 1 }));
    expect(found).toEqual(makeVocab({ fts: { loaded: true, value: makeVocabFts() } }));
    expect(await database.run((db: Prisma.TransactionClient) => getVocabWithFts(db, { id: 2 }))).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getVocabWithFts(db, { id: 0 }))).rejects.toThrow(
      VocabValidationError,
    );
  });

  test('getVocabWithDocsize loads the record of an indexed word, or gives nothing', async () => {
    const unindexed = await database.run((db: Prisma.TransactionClient) => getVocabWithDocsize(db, { id: 1 }));
    expect(unindexed?.docsize).toEqual({ loaded: true, value: undefined });
    await database.run(
      (db: Prisma.TransactionClient) => db.$executeRaw`INSERT INTO vocab_fts (rowid, word) VALUES (1, 'lighthouse')`,
    );
    const indexed = await database.run((db: Prisma.TransactionClient) => getVocabWithDocsize(db, { id: 1 }));
    expect(indexed?.docsize).toEqual({ loaded: true, value: makeVocabFtsDocsize() });
    expect(await database.run((db: Prisma.TransactionClient) => getVocabWithDocsize(db, { id: 2 }))).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getVocabWithDocsize(db, { id: 1.5 }))).rejects.toThrow(
      VocabValidationError,
    );
  });

  test('getVocabCount counts the words', async () => {
    expect(await database.run(getVocabCount)).toBe(1);
  });
});
