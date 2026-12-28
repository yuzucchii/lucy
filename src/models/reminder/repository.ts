import type { Prisma } from '../../generated/prisma/client';
import type { Reminder } from './domain';
import type { AddReminderInput } from './dto';
import { toReminder } from './mapper';
import type { ReminderPrismaModel } from './prisma';
import { toNewReminderPrisma } from './reverseMapper';

/**
 * Writes a new reminder.
 *
 * @param db The connection.
 * @param reminder The reminder, without a number.
 * @returns The reminder with its number.
 */
export async function insertReminder(db: Prisma.TransactionClient, reminder: AddReminderInput): Promise<Reminder> {
  return toReminder(await db.reminders.create({ data: toNewReminderPrisma(reminder) }));
}

/**
 * Reads one reminder.
 *
 * @param db The connection.
 * @param id Its number.
 * @returns The reminder, or undefined.
 */
export async function findReminderById(db: Prisma.TransactionClient, id: number): Promise<Reminder | undefined> {
  const row = await db.reminders.findUnique({ where: { id: BigInt(id) } });
  return row ? toReminder(row) : undefined;
}

/**
 * Reads the reminders of a person.
 *
 * @param db The connection.
 * @param userId The person.
 * @returns The reminders, soonest first, and the first made first among those due at the same time.
 */
export async function findRemindersByUserId(db: Prisma.TransactionClient, userId: string): Promise<Reminder[]> {
  const rows = await db.reminders.findMany({
    where: { user_id: userId },
    orderBy: [{ due_at: 'asc' }, { id: 'asc' }],
  });
  return rows.map((row: ReminderPrismaModel): Reminder => toReminder(row));
}

/**
 * Reads the reminders whose time has come.
 *
 * @param db The connection.
 * @param now The time to compare with, in milliseconds since 1970. A reminder of exactly this time is due.
 * @param limit The most reminders to read.
 * @returns The reminders, longest overdue first.
 */
export async function findDueReminders(db: Prisma.TransactionClient, now: number, limit: number): Promise<Reminder[]> {
  const rows = await db.reminders.findMany({
    where: { due_at: { lte: BigInt(now) } },
    orderBy: [{ due_at: 'asc' }, { id: 'asc' }],
    take: limit,
  });
  return rows.map((row: ReminderPrismaModel): Reminder => toReminder(row));
}

/**
 * Changes when a reminder comes next. When it first came stays as it is.
 *
 * @param db The connection.
 * @param id Its number.
 * @param dueAt The new time, in milliseconds since 1970.
 * @returns How many rows were changed, 0 or 1.
 */
export async function updateReminderDue(db: Prisma.TransactionClient, id: number, dueAt: number): Promise<number> {
  const { count } = await db.reminders.updateMany({ where: { id: BigInt(id) }, data: { due_at: BigInt(dueAt) } });
  return count;
}

/**
 * Removes a reminder.
 *
 * @param db The connection.
 * @param id Its number.
 * @returns How many rows were removed, 0 or 1.
 */
export async function deleteReminderById(db: Prisma.TransactionClient, id: number): Promise<number> {
  const { count } = await db.reminders.deleteMany({ where: { id: BigInt(id) } });
  return count;
}

/**
 * Removes the reminders of a person.
 *
 * @param db The connection.
 * @param userId The person.
 * @returns How many were removed.
 */
export async function deleteRemindersByUserId(db: Prisma.TransactionClient, userId: string): Promise<number> {
  const { count } = await db.reminders.deleteMany({ where: { user_id: userId } });
  return count;
}

/**
 * Counts the reminders.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function countReminders(db: Prisma.TransactionClient): Promise<number> {
  return db.reminders.count();
}
