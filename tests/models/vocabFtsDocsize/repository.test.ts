import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { VocabFtsDocsize } from '../../../src/models/vocabFtsDocsize/domain';
import { VocabFtsDocsizeDataError } from '../../../src/models/vocabFtsDocsize/errors';
import { toVocabFtsDocsize } from '../../../src/models/vocabFtsDocsize/mapper';
import {
  countVocabFtsDocsizes,
  findVocabFtsDocsizeById,
  findVocabFtsDocsizes,
  loadVocabFtsDocsizeVocab,
} from '../../../src/models/vocabFtsDocsize/repository';
import { toVocabFtsDocsizePrisma } from '../../../src/models/vocabFtsDocsize/reverseMapper';
import { makeVocab } from '../../factories/vocab';
import { makeVocabFtsDocsize } from '../../factories/vocabFtsDocsize';

describe('vocabFtsDocsize repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    // Indexing a word is what makes FTS5 record its size.
    await database.run(async (db: Prisma.TransactionClient) => {
      await db.vocab.create({ data: { id: 1, word: 'lighthouse' } });
      await db.vocab.create({ data: { id: 2, word: 'harbour' } });
      await db.$executeRaw`INSERT INTO vocab_fts (rowid, word) SELECT id, word FROM vocab`;
    });
  });
  afterEach(() => database.close());

  test('toVocabFtsDocsize maps a row and refuses an id that is not a number', () => {
    expect(toVocabFtsDocsize({ id: 1n, sz: new Uint8Array([8]) })).toEqual(makeVocabFtsDocsize());
    expect(() => toVocabFtsDocsize({ id: 9007199254740993n, sz: null })).toThrow(VocabFtsDocsizeDataError);
  });

  test('toVocabFtsDocsizePrisma leaves the relation out', () => {
    const loaded = makeVocabFtsDocsize({ vocab: { loaded: true, value: makeVocab() } });
    expect(toVocabFtsDocsizePrisma(loaded)).toEqual({ id: 1n, sz: new Uint8Array([8]) });
    expect(toVocabFtsDocsizePrisma(makeVocabFtsDocsize({ sz: null }))).toEqual({ id: 1n, sz: null });
  });

  test('findVocabFtsDocsizeById reads an entry, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsDocsizeById(db, 1))).toEqual(makeVocabFtsDocsize());
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsDocsizeById(db, 99))).toBeUndefined();
  });

  test('findVocabFtsDocsizes reads by ascending id, up to the limit', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => findVocabFtsDocsizes(db, 10));
    expect(found.map((entry: VocabFtsDocsize) => entry.id)).toEqual([1, 2]);
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsDocsizes(db, 1))).toEqual([makeVocabFtsDocsize()]);
  });

  test('countVocabFtsDocsizes counts the entries', async () => {
    expect(await database.run(countVocabFtsDocsizes)).toBe(2);
  });

  test('loadVocabFtsDocsizeVocab adds the word, if there is one', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => loadVocabFtsDocsizeVocab(db, makeVocabFtsDocsize()));
    expect(loaded.vocab).toEqual({ loaded: true, value: makeVocab() });
    const orphan = await database.run((db: Prisma.TransactionClient) => loadVocabFtsDocsizeVocab(db, makeVocabFtsDocsize({ id: 99 })));
    expect(orphan.vocab).toEqual({ loaded: true, value: undefined });
  });
});
