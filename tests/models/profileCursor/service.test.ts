import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { ProfileCursorValidationError } from '../../../src/models/profileCursor/errors';
import {
  clearProfileCursors,
  getProfileCursor,
  getProfileCursorCount,
  saveProfileCursor,
} from '../../../src/models/profileCursor/service';
import { makeProfileCursor } from '../../factories/profileCursor';

const GENERAL = makeProfileCursor();

describe('profileCursor service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => saveProfileCursor(db, GENERAL));
  });
  afterEach(() => database.close());

  test('saveProfileCursor inserts or replaces and refuses bad input', async () => {
    const moved = makeProfileCursor({ messageId: '1100000000000000002' });
    expect(await database.run((db: Prisma.TransactionClient) => saveProfileCursor(db, moved))).toEqual(moved);
    for (const bad of [{ channelId: 'general' }, { messageId: '' }, { messageId: '9223372036854775808' }]) {
      await expect(
        database.run((db: Prisma.TransactionClient) => saveProfileCursor(db, makeProfileCursor(bad))),
      ).rejects.toThrow(ProfileCursorValidationError);
    }
    expect(
      await database.run((db: Prisma.TransactionClient) => getProfileCursor(db, { channelId: GENERAL.channelId })),
    ).toEqual(moved);
  });

  test('getProfileCursor reads a position, or nothing', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => getProfileCursor(db, { channelId: GENERAL.channelId })),
    ).toEqual(GENERAL);
    expect(
      await database.run((db: Prisma.TransactionClient) => getProfileCursor(db, { channelId: '1' })),
    ).toBeUndefined();
    await expect(
      database.run((db: Prisma.TransactionClient) => getProfileCursor(db, { channelId: '' })),
    ).rejects.toThrow(ProfileCursorValidationError);
  });

  test('clearProfileCursors forgets every position', async () => {
    await database.run(clearProfileCursors);
    expect(await database.run(getProfileCursorCount)).toBe(0);
  });

  test('getProfileCursorCount counts the positions', async () => {
    expect(await database.run(getProfileCursorCount)).toBe(1);
  });
});
