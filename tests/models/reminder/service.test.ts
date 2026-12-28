import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { type Reminder, REPEATS } from '../../../src/models/reminder/domain';
import type { AddReminderInput } from '../../../src/models/reminder/dto';
import { ReminderValidationError } from '../../../src/models/reminder/errors';
import {
  addReminder,
  changeReminderDue,
  getDueReminders,
  getReminder,
  getReminderCount,
  getRemindersOf,
  removeReminder,
  removeRemindersOf,
} from '../../../src/models/reminder/service';
import { makeAddReminderInput, makeReminder } from '../../factories/reminder';

const FIRST = makeReminder();

describe('reminder service', () => {
  let database: Database;

  const add = (overrides: Partial<AddReminderInput> = {}): Promise<Reminder> =>
    database.run((db: Prisma.TransactionClient) => addReminder(db, makeAddReminderInput(overrides)));
  const get = (id: number): Promise<Reminder | undefined> =>
    database.run((db: Prisma.TransactionClient) => getReminder(db, { id }));

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await add();
  });
  afterEach(() => database.close());

  test('addReminder stores every kind of repeat', async () => {
    for (const repeat of REPEATS) {
      const added = await add({ repeat });
      expect(added.repeat).toBe(repeat);
      expect(await get(added.id)).toEqual(added);
    }
  });

  test.each<Partial<AddReminderInput>>([
    { userId: 'alice' },
    { text: '  ' },
    { dueAt: 1.5 },
    { timeZone: 'Mars/Olympus' },
    { timeZone: '' },
    { messageId: '' },
  ])('addReminder refuses %o', async (bad) => {
    await expect(add(bad)).rejects.toThrow(ReminderValidationError);
    expect(await database.run(getReminderCount)).toBe(1);
  });

  test('getReminder returns a reminder or nothing', async () => {
    expect(await get(1)).toEqual(FIRST);
    expect(await get(2)).toBeUndefined();
    await expect(get(0)).rejects.toThrow(ReminderValidationError);
  });

  test('getRemindersOf lists those of one person, soonest first', async () => {
    const sooner = await add({ dueAt: FIRST.dueAt - 1 });
    await add({ userId: '800000000000000002' });
    const of = (userId: string): Promise<Reminder[]> =>
      database.run((db: Prisma.TransactionClient) => getRemindersOf(db, { userId }));
    expect(await of(FIRST.userId)).toEqual([sooner, FIRST]);
    await expect(of('')).rejects.toThrow(ReminderValidationError);
  });

  test('getDueReminders lists what is due at that very moment', async () => {
    const due = (now: number, limit: number = 5): Promise<Reminder[]> =>
      database.run((db: Prisma.TransactionClient) => getDueReminders(db, { now, limit }));
    expect(await due(FIRST.dueAt - 1)).toEqual([]);
    expect(await due(FIRST.dueAt)).toEqual([FIRST]);
    await expect(due(FIRST.dueAt, 0)).rejects.toThrow(ReminderValidationError);
  });

  test('changeReminderDue says whether there is such a reminder', async () => {
    const change = (id: number, dueAt: number): Promise<boolean> =>
      database.run((db: Prisma.TransactionClient) => changeReminderDue(db, { id, dueAt }));
    expect(await change(1, 5)).toBe(true);
    expect(await get(1)).toEqual(makeReminder({ dueAt: 5 }));
    expect(await change(2, 5)).toBe(false);
    await expect(change(1, 0.5)).rejects.toThrow(ReminderValidationError);
  });

  test('removeReminder says whether there was one', async () => {
    const remove = (id: number): Promise<boolean> =>
      database.run((db: Prisma.TransactionClient) => removeReminder(db, { id }));
    expect(await remove(1)).toBe(true);
    expect(await remove(1)).toBe(false);
    await expect(remove(-1)).rejects.toThrow(ReminderValidationError);
  });

  test('removeRemindersOf says how many it removed', async () => {
    await add();
    const remove = (userId: string): Promise<number> =>
      database.run((db: Prisma.TransactionClient) => removeRemindersOf(db, { userId }));
    expect(await remove('800000000000000002')).toBe(0);
    expect(await remove(FIRST.userId)).toBe(2);
    await expect(remove('x')).rejects.toThrow(ReminderValidationError);
  });

  test('getReminderCount counts the reminders', async () => {
    expect(await database.run(getReminderCount)).toBe(1);
  });
});
