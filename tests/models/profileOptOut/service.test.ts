import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { ProfileOptOutValidationError } from '../../../src/models/profileOptOut/errors';
import {
  getProfileOptOutCount,
  isProfileOptedOut,
  recordProfileOptOut,
} from '../../../src/models/profileOptOut/service';
import { makeProfileOptOut } from '../../factories/profileOptOut';

const ALICE = makeProfileOptOut();

describe('profileOptOut service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => recordProfileOptOut(db, ALICE));
  });
  afterEach(() => database.close());

  test('recordProfileOptOut keeps the first time and refuses bad input', async () => {
    const later = makeProfileOptOut({ optedOutAt: ALICE.optedOutAt + 1 });
    expect(await database.run((db: Prisma.TransactionClient) => recordProfileOptOut(db, later))).toEqual(ALICE);
    for (const bad of [{ userId: 'alice' }, { optedOutAt: 1.5 }]) {
      await expect(
        database.run((db: Prisma.TransactionClient) => recordProfileOptOut(db, makeProfileOptOut(bad))),
      ).rejects.toThrow(ProfileOptOutValidationError);
    }
    expect(await database.run(getProfileOptOutCount)).toBe(1);
  });

  test('isProfileOptedOut says whether the person did', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => isProfileOptedOut(db, { userId: ALICE.userId })),
    ).toBe(true);
    expect(await database.run((db: Prisma.TransactionClient) => isProfileOptedOut(db, { userId: '1' }))).toBe(false);
    await expect(
      database.run((db: Prisma.TransactionClient) => isProfileOptedOut(db, { userId: '' })),
    ).rejects.toThrow(ProfileOptOutValidationError);
  });

  test('getProfileOptOutCount counts the opt-outs', async () => {
    expect(await database.run(getProfileOptOutCount)).toBe(1);
  });
});
