import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { toProfile } from '../../../src/models/profile/mapper';
import {
  countProfiles,
  deleteProfileByUserId,
  findProfiles,
  upsertProfile,
} from '../../../src/models/profile/repository';
import { toProfilePrisma } from '../../../src/models/profile/reverseMapper';
import { makeProfile } from '../../factories/profile';

const ALICE = makeProfile();
const BOB = makeProfile({ userId: '800000000000000002', updatedAt: 1 });
const ROW = { user_id: '800000000000000001', updated_at: 1_767_225_600_000n, detail_count: 3 };

describe('profile repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      for (const profile of [BOB, ALICE]) await upsertProfile(db, profile);
    });
  });
  afterEach(() => database.close());

  test('toProfile reads a row', () => {
    expect(toProfile(ROW)).toEqual(ALICE);
  });

  test('toProfilePrisma gives the row', () => {
    expect(toProfilePrisma(ALICE)).toEqual(ROW);
  });

  test('upsertProfile replaces the entry of a person', async () => {
    const changed = makeProfile({ detailCount: 7 });
    await database.run((db: Prisma.TransactionClient) => upsertProfile(db, changed));
    expect(await database.run(findProfiles)).toEqual([changed, BOB]);
  });

  test('deleteProfileByUserId says how many it removed', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => deleteProfileByUserId(db, ALICE.userId))).toBe(1);
    expect(await database.run((db: Prisma.TransactionClient) => deleteProfileByUserId(db, ALICE.userId))).toBe(0);
  });

  test('findProfiles orders by user id', async () => {
    expect(await database.run(findProfiles)).toEqual([ALICE, BOB]);
  });

  test('countProfiles counts the profiles', async () => {
    expect(await database.run(countProfiles)).toBe(2);
  });
});
