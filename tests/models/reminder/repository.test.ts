import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { Reminder } from '../../../src/models/reminder/domain';
import { ReminderDataError } from '../../../src/models/reminder/errors';
import { toReminder } from '../../../src/models/reminder/mapper';
import {
  countReminders,
  deleteReminderById,
  deleteRemindersByUserId,
  findDueReminders,
  findReminderById,
  findRemindersByUserId,
  insertReminder,
  updateReminderDue,
} from '../../../src/models/reminder/repository';
import { toNewReminderPrisma } from '../../../src/models/reminder/reverseMapper';
import { makeAddReminderInput, makeReminder } from '../../factories/reminder';

const BOB = '800000000000000002';
const NEW_ROW = {
  user_id: '800000000000000001',
  guild_id: '900000000000000001',
  channel_id: '900000000000000010',
  message_id: null,
  text: 'water the plants',
  due_at: 1_767_312_000_000n,
  first_due_at: 1_767_312_000_000n,
  repeat: 'none',
  time_zone: 'Europe/Berlin',
  private: 0,
  created_at: 1_767_225_600_000n,
};

const ids = (reminders: readonly Reminder[]): number[] => reminders.map((reminder: Reminder) => reminder.id);

describe('reminder repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      await insertReminder(db, makeAddReminderInput({ dueAt: 30 }));
      await insertReminder(db, makeAddReminderInput({ dueAt: 10 }));
      await insertReminder(db, makeAddReminderInput({ dueAt: 20, userId: BOB }));
      await insertReminder(db, makeAddReminderInput({ dueAt: 10 }));
    });
  });
  afterEach(() => database.close());

  test('toReminder reads a row and refuses an unknown repeat', () => {
    expect(toReminder({ id: 1n, ...NEW_ROW })).toEqual(makeReminder());
    expect(toReminder({ id: 1n, ...NEW_ROW, private: 1, first_due_at: 5n })).toEqual(
      makeReminder({ private: true, firstDueAt: 5 }),
    );
    expect(() => toReminder({ id: 1n, ...NEW_ROW, repeat: 'hourly' })).toThrow(ReminderDataError);
  });

  test('toNewReminderPrisma gives the row without a number, first due when it is due', () => {
    expect(toNewReminderPrisma(makeAddReminderInput())).toEqual(NEW_ROW);
  });

  test('insertReminder gives the reminder back with its number', async () => {
    const input = makeAddReminderInput({ messageId: '1100000000000000001', repeat: 'weekdays', private: true });
    const added = await database.run((db: Prisma.TransactionClient) => insertReminder(db, input));
    expect(added).toEqual({ id: 5, ...input, firstDueAt: input.dueAt });
    expect(await database.run((db: Prisma.TransactionClient) => findReminderById(db, 5))).toEqual(added);
  });

  test('insertReminder never gives a number twice', async () => {
    await database.run((db: Prisma.TransactionClient) => deleteReminderById(db, 4));
    const added = await database.run((db: Prisma.TransactionClient) => insertReminder(db, makeAddReminderInput()));
    expect(added.id).toBe(5);
  });

  test('findReminderById finds nothing for a number that was never given', async () => {
    for (const id of [99, Number.MAX_SAFE_INTEGER]) {
      expect(await database.run((db: Prisma.TransactionClient) => findReminderById(db, id))).toBeUndefined();
    }
  });

  test('findRemindersByUserId returns those of the person, soonest first', async () => {
    const found = await database.run((db: Prisma.TransactionClient) =>
      findRemindersByUserId(db, makeReminder().userId),
    );
    expect(ids(found)).toEqual([2, 4, 1]);
  });

  test('findDueReminders returns what is due by now, longest overdue first, up to the limit', async () => {
    const due = async (now: number, limit: number): Promise<number[]> =>
      ids(await database.run((db: Prisma.TransactionClient) => findDueReminders(db, now, limit)));
    expect(await due(9, 10)).toEqual([]);
    expect(await due(20, 10)).toEqual([2, 4, 3]);
    expect(await due(30, 3)).toEqual([2, 4, 3]);
  });

  test('updateReminderDue moves a reminder and keeps when it first came', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => updateReminderDue(db, 1, 99))).toBe(1);
    expect(await database.run((db: Prisma.TransactionClient) => findReminderById(db, 1))).toMatchObject({
      dueAt: 99,
      firstDueAt: 30,
    });
    expect(await database.run((db: Prisma.TransactionClient) => updateReminderDue(db, 9, 99))).toBe(0);
  });

  test('deleteReminderById says how many it removed', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => deleteReminderById(db, 1))).toBe(1);
    expect(await database.run((db: Prisma.TransactionClient) => deleteReminderById(db, 1))).toBe(0);
  });

  test('deleteRemindersByUserId leaves those of others', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => deleteRemindersByUserId(db, makeReminder().userId)),
    ).toBe(3);
    expect(ids(await database.run((db: Prisma.TransactionClient) => findRemindersByUserId(db, BOB)))).toEqual([3]);
  });

  test('countReminders counts the reminders', async () => {
    expect(await database.run(countReminders)).toBe(4);
  });
});
