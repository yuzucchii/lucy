import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { toUsageDay } from '../../../src/models/usageDay/mapper';
import {
  addToUsageDay,
  countUsageDays,
  deleteUsageDaysByUserId,
  findUsageDay,
  findUsageDaysSince,
  findUsageTotalByUserId,
  incrementQuestions,
} from '../../../src/models/usageDay/repository';
import { toUsageDayPrisma } from '../../../src/models/usageDay/reverseMapper';
import { makeUsageDay } from '../../factories/usageDay';

const ALICE = makeUsageDay();
const BOB = makeUsageDay({ userId: '800000000000000002' });
const NEXT = makeUsageDay({ day: '2026-01-02' });
const ROW = {
  user_id: '800000000000000001',
  day: '2026-01-01',
  questions: 1,
  prompt_tokens: 1_200n,
  completion_tokens: 90n,
};

describe('usageDay repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      for (const usage of [NEXT, BOB, ALICE]) await addToUsageDay(db, usage);
    });
  });
  afterEach(() => database.close());

  test('toUsageDay reads a row', () => {
    expect(toUsageDay(ROW)).toEqual(ALICE);
  });

  test('toUsageDayPrisma gives the row', () => {
    expect(toUsageDayPrisma(ALICE)).toEqual(ROW);
  });

  test('incrementQuestions counts up to the limit and then writes nothing', async () => {
    const count = (userId: string, limit: number | null): Promise<number | undefined> =>
      database.run((db: Prisma.TransactionClient) => incrementQuestions(db, userId, ALICE.day, limit));
    expect(await count(ALICE.userId, 2)).toBe(2);
    expect(await count(ALICE.userId, 2)).toBeUndefined();
    expect(await count(ALICE.userId, null)).toBe(3);
    // The first question of a day is an insert.
    expect(await count('800000000000000005', 0)).toBeUndefined();
    expect(await count('800000000000000005', 1)).toBe(1);
    expect(await count('800000000000000006', null)).toBe(1);
    expect(await database.run(countUsageDays)).toBe(5);
  });

  test('addToUsageDay adds to every counter of that day, beyond 32 bits', async () => {
    const more = makeUsageDay({ questions: 2, promptTokens: 5_000_000_000, completionTokens: 10 });
    await database.run((db: Prisma.TransactionClient) => addToUsageDay(db, more));
    expect(
      await database.run((db: Prisma.TransactionClient) => findUsageDay(db, ALICE.userId, ALICE.day)),
    ).toEqual(makeUsageDay({ questions: 3, promptTokens: 5_000_001_200, completionTokens: 100 }));
  });

  test('findUsageDay reads a day of a person, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findUsageDay(db, BOB.userId, BOB.day))).toEqual(BOB);
    expect(
      await database.run((db: Prisma.TransactionClient) => findUsageDay(db, BOB.userId, NEXT.day)),
    ).toBeUndefined();
  });

  test('findUsageDaysSince includes the day and orders by day, then by person', async () => {
    const since = (day: string): Promise<unknown> =>
      database.run((db: Prisma.TransactionClient) => findUsageDaysSince(db, day));
    expect(await since('2026-01-01')).toEqual([ALICE, BOB, NEXT]);
    expect(await since('2026-01-02')).toEqual([NEXT]);
  });

  test('deleteUsageDaysByUserId removes all days of that person', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => deleteUsageDaysByUserId(db, ALICE.userId))).toBe(2);
    expect(await database.run(countUsageDays)).toBe(1);
  });

  test('deleteUsageDaysByUserId leaves the days from another on', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => deleteUsageDaysByUserId(db, ALICE.userId, NEXT.day)),
    ).toBe(1);
    expect(await database.run((db: Prisma.TransactionClient) => findUsageDaysSince(db, ALICE.day))).toEqual([BOB, NEXT]);
  });

  test('findUsageTotalByUserId adds up the days of that person and finds the first', async () => {
    const total = (userId: string): Promise<unknown> =>
      database.run((db: Prisma.TransactionClient) => findUsageTotalByUserId(db, userId));
    expect(await total(ALICE.userId)).toEqual({ questions: 2, firstDay: ALICE.day });
    expect(await total('800000000000000005')).toBeUndefined();
  });

  test('countUsageDays counts the days', async () => {
    expect(await database.run(countUsageDays)).toBe(3);
  });
});
