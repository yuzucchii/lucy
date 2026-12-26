import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { Vocab } from '../../../src/models/vocab/domain';
import type { VocabDelete } from '../../../src/models/vocabDelete/domain';
import {
  countVocab,
  findVocabById,
  findVocabByPrefix,
  findVocabByWords,
  insertNewVocabWords,
  loadVocabDeletes,
  loadVocabDocsize,
  loadVocabFts,
} from '../../../src/models/vocab/repository';
import { makeVocab } from '../../factories/vocab';
import { makeVocabFts } from '../../factories/vocabFts';
import { makeVocabFtsDocsize } from '../../factories/vocabFtsDocsize';

describe('vocab repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => insertNewVocabWords(db, ['lighthouse', 'light', 'harbour']));
  });
  afterEach(() => database.close());

  test('findVocabById reads a word, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findVocabById(db, 1))).toEqual(makeVocab());
    expect(await database.run((db: Prisma.TransactionClient) => findVocabById(db, 99))).toBeUndefined();
  });

  test('findVocabByWords returns the known ones', async () => {
    const found = await database.run((db: Prisma.TransactionClient) =>
      findVocabByWords(db, ['harbour', 'nothing', 'light']),
    );
    expect(found.map((vocab: Vocab) => vocab.word)).toEqual(['light', 'harbour']);
  });

  test('findVocabByPrefix returns the shortest first, up to the limit', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => findVocabByPrefix(db, 'ligh', 10));
    expect(found.map((vocab: Vocab) => vocab.word)).toEqual(['light', 'lighthouse']);
    expect(await database.run((db: Prisma.TransactionClient) => findVocabByPrefix(db, 'ligh', 1))).toHaveLength(1);
  });

  test('insertNewVocabWords skips known words and repeats', async () => {
    const added = await database.run((db: Prisma.TransactionClient) =>
      insertNewVocabWords(db, ['light', 'buoy', 'buoy']),
    );
    expect(added).toEqual([makeVocab({ id: 4, word: 'buoy' })]);
  });

  test('countVocab counts the words', async () => {
    expect(await database.run(countVocab)).toBe(3);
  });

  test('loadVocabDeletes adds the variants of that word only', async () => {
    await database.run((db: Prisma.TransactionClient) =>
      db.vocab_deletes.createMany({
        data: [
          { variant: 'ight', word_id: 2 },
          { variant: 'ligt', word_id: 2 },
          { variant: 'x', word_id: 3 },
        ],
      }),
    );
    const loaded = await database.run((db: Prisma.TransactionClient) =>
      loadVocabDeletes(db, makeVocab({ id: 2, word: 'light' })),
    );
    expect(loaded.deletes.value.map((entry: VocabDelete) => entry.variant)).toEqual(['ight', 'ligt']);
  });

  test('loadVocabFts finds the entry of every stored word, indexed or not', async () => {
    // Nothing was indexed: FTS5 reads the row from `vocab`.
    const unindexed = await database.run((db: Prisma.TransactionClient) => loadVocabFts(db, makeVocab()));
    expect(unindexed.fts).toEqual({ loaded: true, value: makeVocabFts() });
    const missing = await database.run((db: Prisma.TransactionClient) => loadVocabFts(db, makeVocab({ id: 99 })));
    expect(missing.fts).toEqual({ loaded: true, value: undefined });
  });

  test('loadVocabDocsize finds a record for indexed words only', async () => {
    await database.run(
      (db: Prisma.TransactionClient) => db.$executeRaw`INSERT INTO vocab_fts (rowid, word) VALUES (1, 'lighthouse')`,
    );
    const indexed = await database.run((db: Prisma.TransactionClient) => loadVocabDocsize(db, makeVocab()));
    expect(indexed.docsize).toEqual({ loaded: true, value: makeVocabFtsDocsize() });
    const unindexed = await database.run((db: Prisma.TransactionClient) =>
      loadVocabDocsize(db, makeVocab({ id: 2, word: 'light' })),
    );
    expect(unindexed.docsize).toEqual({ loaded: true, value: undefined });
  });
});
