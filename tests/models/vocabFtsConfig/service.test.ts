import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { VocabFtsConfigNotFoundError, VocabFtsConfigValidationError } from '../../../src/models/vocabFtsConfig/errors';
import {
  getVocabFtsConfig,
  getVocabFtsConfigCount,
  listVocabFtsConfigs,
  requireVocabFtsConfig,
} from '../../../src/models/vocabFtsConfig/service';
import { makeVocabFtsConfig } from '../../factories/vocabFtsConfig';

describe('vocabFtsConfig service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
  });
  afterEach(() => database.close());

  test('getVocabFtsConfig reads a setting, or nothing, and refuses an empty name', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => getVocabFtsConfig(db, { key: 'version' }))).toEqual(makeVocabFtsConfig());
    expect(await database.run((db: Prisma.TransactionClient) => getVocabFtsConfig(db, { key: 'missing' }))).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getVocabFtsConfig(db, { key: '' }))).rejects.toThrow(VocabFtsConfigValidationError);
  });

  test('requireVocabFtsConfig fails for a missing name', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => requireVocabFtsConfig(db, { key: 'version' }))).toEqual(makeVocabFtsConfig());
    await expect(database.run((db: Prisma.TransactionClient) => requireVocabFtsConfig(db, { key: 'missing' }))).rejects.toThrow(
      VocabFtsConfigNotFoundError,
    );
    await expect(database.run((db: Prisma.TransactionClient) => requireVocabFtsConfig(db, { key: '' }))).rejects.toThrow(
      VocabFtsConfigValidationError,
    );
  });

  test('listVocabFtsConfigs validates the limit', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => listVocabFtsConfigs(db, { limit: 5 }))).toEqual([makeVocabFtsConfig()]);
    await expect(database.run((db: Prisma.TransactionClient) => listVocabFtsConfigs(db, { limit: 0 }))).rejects.toThrow(
      VocabFtsConfigValidationError,
    );
  });

  test('getVocabFtsConfigCount counts the settings', async () => {
    expect(await database.run(getVocabFtsConfigCount)).toBe(1);
  });
});
