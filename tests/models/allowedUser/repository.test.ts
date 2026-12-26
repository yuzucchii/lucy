import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { AllowedUserDataError } from '../../../src/models/allowedUser/errors';
import { toAllowedUser } from '../../../src/models/allowedUser/mapper';
import {
  countAllowedUsers,
  deleteAllowedUserByUserId,
  findAllowedUsers,
  upsertAllowedUser,
} from '../../../src/models/allowedUser/repository';
import { toAllowedUserPrisma } from '../../../src/models/allowedUser/reverseMapper';
import { makeAllowedUser } from '../../factories/allowedUser';

const ALICE = makeAllowedUser();
const BOB = makeAllowedUser({ userId: '800000000000000002', level: 'admin' });
const EARLY = makeAllowedUser({ userId: '800000000000000003', addedAt: 1 });
const ROW = { user_id: '800000000000000001', level: 'member', added_at: 1_767_225_600_000n };

describe('allowedUser repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      for (const user of [BOB, ALICE, EARLY]) await upsertAllowedUser(db, user);
    });
  });
  afterEach(() => database.close());

  test('toAllowedUser reads a row and refuses an unknown level', () => {
    expect(toAllowedUser(ROW)).toEqual(ALICE);
    expect(() => toAllowedUser({ ...ROW, level: 'owner' })).toThrow(AllowedUserDataError);
  });

  test('toAllowedUserPrisma gives the row', () => {
    expect(toAllowedUserPrisma(ALICE)).toEqual(ROW);
  });

  test('upsertAllowedUser replaces what is stored for a person', async () => {
    const changed = makeAllowedUser({ level: 'admin', addedAt: 2 });
    await database.run((db: Prisma.TransactionClient) => upsertAllowedUser(db, changed));
    expect(await database.run(findAllowedUsers)).toEqual([EARLY, changed, BOB]);
  });

  test('deleteAllowedUserByUserId says how many it removed', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => deleteAllowedUserByUserId(db, ALICE.userId))).toBe(1);
    expect(await database.run((db: Prisma.TransactionClient) => deleteAllowedUserByUserId(db, ALICE.userId))).toBe(0);
  });

  test('findAllowedUsers orders by the time added, then by id', async () => {
    expect(await database.run(findAllowedUsers)).toEqual([EARLY, ALICE, BOB]);
  });

  test('countAllowedUsers counts the users', async () => {
    expect(await database.run(countAllowedUsers)).toBe(3);
  });
});
