import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { AllowedUserValidationError } from '../../../src/models/allowedUser/errors';
import {
  getAllowedUserCount,
  getAllowedUsers,
  removeAllowedUser,
  saveAllowedUser,
} from '../../../src/models/allowedUser/service';
import { makeAllowedUser } from '../../factories/allowedUser';

const ALICE = makeAllowedUser();

describe('allowedUser service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => saveAllowedUser(db, ALICE));
  });
  afterEach(() => database.close());

  test('saveAllowedUser inserts or replaces and refuses bad input', async () => {
    const changed = makeAllowedUser({ level: 'admin' });
    expect(await database.run((db: Prisma.TransactionClient) => saveAllowedUser(db, changed))).toEqual(changed);
    for (const bad of [{ userId: '' }, { userId: 'alice' }, { userId: '1'.repeat(21) }, { addedAt: 1.5 }]) {
      await expect(
        database.run((db: Prisma.TransactionClient) => saveAllowedUser(db, makeAllowedUser(bad))),
      ).rejects.toThrow(AllowedUserValidationError);
    }
    expect(await database.run(getAllowedUsers)).toEqual([changed]);
  });

  test('removeAllowedUser says whether the person was there', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => removeAllowedUser(db, { userId: ALICE.userId })),
    ).toBe(true);
    expect(
      await database.run((db: Prisma.TransactionClient) => removeAllowedUser(db, { userId: ALICE.userId })),
    ).toBe(false);
    await expect(
      database.run((db: Prisma.TransactionClient) => removeAllowedUser(db, { userId: 'alice' })),
    ).rejects.toThrow(AllowedUserValidationError);
  });

  test('getAllowedUsers lists the users in order', async () => {
    const early = makeAllowedUser({ userId: '800000000000000002', addedAt: 1 });
    await database.run((db: Prisma.TransactionClient) => saveAllowedUser(db, early));
    expect(await database.run(getAllowedUsers)).toEqual([early, ALICE]);
  });

  test('getAllowedUserCount counts the users', async () => {
    expect(await database.run(getAllowedUserCount)).toBe(1);
  });
});
