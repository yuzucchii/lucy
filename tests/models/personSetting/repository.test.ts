import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { toPersonSetting } from '../../../src/models/personSetting/mapper';
import {
  countPersonSettings,
  deletePersonSettingByUserId,
  findPersonSettingByUserId,
  upsertPersonSetting,
} from '../../../src/models/personSetting/repository';
import { toPersonSettingPrisma } from '../../../src/models/personSetting/reverseMapper';
import { makePersonSetting } from '../../factories/personSetting';

const ALICE = makePersonSetting();
const ROW = { user_id: '800000000000000001', time_zone: 'Europe/Berlin' };

describe('personSetting repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => upsertPersonSetting(db, ALICE));
  });
  afterEach(() => database.close());

  test('toPersonSetting reads a row', () => {
    expect(toPersonSetting(ROW)).toEqual(ALICE);
  });

  test('toPersonSettingPrisma gives the row', () => {
    expect(toPersonSettingPrisma(ALICE)).toEqual(ROW);
  });

  test('upsertPersonSetting replaces what is stored for a person', async () => {
    const changed = makePersonSetting({ timeZone: 'Asia/Tokyo' });
    await database.run((db: Prisma.TransactionClient) => upsertPersonSetting(db, changed));
    expect(
      await database.run((db: Prisma.TransactionClient) => findPersonSettingByUserId(db, ALICE.userId)),
    ).toEqual(changed);
    expect(await database.run(countPersonSettings)).toBe(1);
  });

  test('findPersonSettingByUserId reads the settings, or nothing', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => findPersonSettingByUserId(db, ALICE.userId)),
    ).toEqual(ALICE);
    expect(
      await database.run((db: Prisma.TransactionClient) => findPersonSettingByUserId(db, '800000000000000002')),
    ).toBeUndefined();
  });

  test('deletePersonSettingByUserId says how many it removed', async () => {
    const remove = (): Promise<number> =>
      database.run((db: Prisma.TransactionClient) => deletePersonSettingByUserId(db, ALICE.userId));
    expect(await remove()).toBe(1);
    expect(await remove()).toBe(0);
  });

  test('countPersonSettings counts the people', async () => {
    expect(await database.run(countPersonSettings)).toBe(1);
  });
});
