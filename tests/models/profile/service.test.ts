import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { ProfileValidationError } from '../../../src/models/profile/errors';
import { getProfileCount, getProfiles, removeProfile, saveProfile } from '../../../src/models/profile/service';
import { makeProfile } from '../../factories/profile';

const ALICE = makeProfile();

describe('profile service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => saveProfile(db, ALICE));
  });
  afterEach(() => database.close());

  test('saveProfile inserts or replaces and refuses bad input', async () => {
    const changed = makeProfile({ detailCount: 0 });
    expect(await database.run((db: Prisma.TransactionClient) => saveProfile(db, changed))).toEqual(changed);
    for (const bad of [{ userId: 'alice' }, { updatedAt: 1.5 }, { detailCount: -1 }]) {
      await expect(
        database.run((db: Prisma.TransactionClient) => saveProfile(db, makeProfile(bad))),
      ).rejects.toThrow(ProfileValidationError);
    }
    expect(await database.run(getProfiles)).toEqual([changed]);
  });

  test('removeProfile says whether there was one', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => removeProfile(db, { userId: ALICE.userId })),
    ).toBe(true);
    expect(
      await database.run((db: Prisma.TransactionClient) => removeProfile(db, { userId: ALICE.userId })),
    ).toBe(false);
    await expect(
      database.run((db: Prisma.TransactionClient) => removeProfile(db, { userId: '' })),
    ).rejects.toThrow(ProfileValidationError);
  });

  test('getProfiles lists the profiles by user id', async () => {
    const other = makeProfile({ userId: '800000000000000000' });
    await database.run((db: Prisma.TransactionClient) => saveProfile(db, other));
    expect(await database.run(getProfiles)).toEqual([other, ALICE]);
  });

  test('getProfileCount counts the profiles', async () => {
    expect(await database.run(getProfileCount)).toBe(1);
  });
});
