import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { toVocabFtsConfig } from '../../../src/models/vocabFtsConfig/mapper';
import {
  countVocabFtsConfigs,
  findVocabFtsConfigByKey,
  findVocabFtsConfigs,
} from '../../../src/models/vocabFtsConfig/repository';
import { toVocabFtsConfigPrisma } from '../../../src/models/vocabFtsConfig/reverseMapper';
import { makeVocabFtsConfig } from '../../factories/vocabFtsConfig';

describe('vocabFtsConfig repository', () => {
  let database: Database;

  beforeEach(async () => {
    // FTS5 writes its `version` setting when the index is created.
    database = await openDatabase(':memory:');
  });
  afterEach(() => database.close());

  test('findVocabFtsConfigByKey reads a setting, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsConfigByKey(db, 'version'))).toEqual(makeVocabFtsConfig());
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsConfigByKey(db, 'missing'))).toBeUndefined();
  });

  test('findVocabFtsConfigs reads up to the limit', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findVocabFtsConfigs(db, 10))).toEqual([makeVocabFtsConfig()]);
  });

  test('countVocabFtsConfigs counts the settings', async () => {
    expect(await database.run(countVocabFtsConfigs)).toBe(1);
  });

  test('toVocabFtsConfig and toVocabFtsConfigPrisma are inverses', () => {
    expect(toVocabFtsConfig({ k: 'version', v: 4n })).toEqual(makeVocabFtsConfig());
    expect(toVocabFtsConfigPrisma(makeVocabFtsConfig())).toEqual({ k: 'version', v: 4n });
    expect(toVocabFtsConfig({ k: 'version', v: null })).toEqual(makeVocabFtsConfig({ value: null }));
    expect(toVocabFtsConfigPrisma(makeVocabFtsConfig({ value: null }))).toEqual({ k: 'version', v: null });
  });
});
