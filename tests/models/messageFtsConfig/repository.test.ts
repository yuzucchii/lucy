import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { toMessageFtsConfig } from '../../../src/models/messageFtsConfig/mapper';
import {
  countMessageFtsConfigs,
  findMessageFtsConfigByKey,
  findMessageFtsConfigs,
} from '../../../src/models/messageFtsConfig/repository';
import { toMessageFtsConfigPrisma } from '../../../src/models/messageFtsConfig/reverseMapper';
import { makeMessageFtsConfig } from '../../factories/messageFtsConfig';

describe('messageFtsConfig repository', () => {
  let database: Database;

  beforeEach(async () => {
    // FTS5 writes its `version` setting when the index is created.
    database = await openDatabase(':memory:');
  });
  afterEach(() => database.close());

  test('findMessageFtsConfigByKey reads a setting, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsConfigByKey(db, 'version'))).toEqual(makeMessageFtsConfig());
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsConfigByKey(db, 'missing'))).toBeUndefined();
  });

  test('findMessageFtsConfigs reads up to the limit', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsConfigs(db, 10))).toEqual([makeMessageFtsConfig()]);
  });

  test('countMessageFtsConfigs counts the settings', async () => {
    expect(await database.run(countMessageFtsConfigs)).toBe(1);
  });

  test('toMessageFtsConfig and toMessageFtsConfigPrisma are inverses', () => {
    expect(toMessageFtsConfig({ k: 'version', v: 4n })).toEqual(makeMessageFtsConfig());
    expect(toMessageFtsConfigPrisma(makeMessageFtsConfig())).toEqual({ k: 'version', v: 4n });
    expect(toMessageFtsConfig({ k: 'version', v: null })).toEqual(makeMessageFtsConfig({ value: null }));
    expect(toMessageFtsConfigPrisma(makeMessageFtsConfig({ value: null }))).toEqual({ k: 'version', v: null });
  });
});
