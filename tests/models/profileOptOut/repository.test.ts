import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { toProfileOptOut } from '../../../src/models/profileOptOut/mapper';
import {
  addProfileOptOut,
  countProfileOptOuts,
  findProfileOptOutByUserId,
} from '../../../src/models/profileOptOut/repository';
import { toProfileOptOutPrisma } from '../../../src/models/profileOptOut/reverseMapper';
import { makeProfileOptOut } from '../../factories/profileOptOut';

const ALICE = makeProfileOptOut();
const ROW = { user_id: '800000000000000001', opted_out_at: 1_767_225_600_000n };

describe('profileOptOut repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => addProfileOptOut(db, ALICE));
  });
  afterEach(() => database.close());

  test('toProfileOptOut reads a row', () => {
    expect(toProfileOptOut(ROW)).toEqual(ALICE);
  });

  test('toProfileOptOutPrisma gives the row', () => {
    expect(toProfileOptOutPrisma(ALICE)).toEqual(ROW);
  });

  test('addProfileOptOut keeps the first time', async () => {
    const later = makeProfileOptOut({ optedOutAt: ALICE.optedOutAt + 1 });
    expect(await database.run((db: Prisma.TransactionClient) => addProfileOptOut(db, later))).toEqual(ALICE);
    expect(await database.run(countProfileOptOuts)).toBe(1);
  });

  test('findProfileOptOutByUserId reads an opt-out, or nothing', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => findProfileOptOutByUserId(db, ALICE.userId)),
    ).toEqual(ALICE);
    expect(await database.run((db: Prisma.TransactionClient) => findProfileOptOutByUserId(db, '1'))).toBeUndefined();
  });

  test('countProfileOptOuts counts the opt-outs', async () => {
    expect(await database.run(countProfileOptOuts)).toBe(1);
  });
});
