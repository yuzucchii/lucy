import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import {
  MessageFtsConfigNotFoundError,
  MessageFtsConfigValidationError,
} from '../../../src/models/messageFtsConfig/errors';
import {
  getMessageFtsConfig,
  getMessageFtsConfigCount,
  listMessageFtsConfigs,
  requireMessageFtsConfig,
} from '../../../src/models/messageFtsConfig/service';
import { makeMessageFtsConfig } from '../../factories/messageFtsConfig';

describe('messageFtsConfig service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
  });
  afterEach(() => database.close());

  test('getMessageFtsConfig reads a setting, or nothing, and refuses an empty name', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => getMessageFtsConfig(db, { key: 'version' }))).toEqual(makeMessageFtsConfig());
    expect(await database.run((db: Prisma.TransactionClient) => getMessageFtsConfig(db, { key: 'missing' }))).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getMessageFtsConfig(db, { key: '' }))).rejects.toThrow(
      MessageFtsConfigValidationError,
    );
  });

  test('requireMessageFtsConfig fails for a missing name', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => requireMessageFtsConfig(db, { key: 'version' }))).toEqual(makeMessageFtsConfig());
    await expect(database.run((db: Prisma.TransactionClient) => requireMessageFtsConfig(db, { key: 'missing' }))).rejects.toThrow(
      MessageFtsConfigNotFoundError,
    );
    await expect(database.run((db: Prisma.TransactionClient) => requireMessageFtsConfig(db, { key: '' }))).rejects.toThrow(
      MessageFtsConfigValidationError,
    );
  });

  test('listMessageFtsConfigs validates the limit', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => listMessageFtsConfigs(db, { limit: 5 }))).toEqual([makeMessageFtsConfig()]);
    await expect(database.run((db: Prisma.TransactionClient) => listMessageFtsConfigs(db, { limit: 0 }))).rejects.toThrow(
      MessageFtsConfigValidationError,
    );
  });

  test('getMessageFtsConfigCount counts the settings', async () => {
    expect(await database.run(getMessageFtsConfigCount)).toBe(1);
  });
});
