import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { Reminder } from './domain';
import type {
  AddReminderInput,
  ChangeReminderDueInput,
  FindDueRemindersInput,
  FindReminderInput,
  FindRemindersOfInput,
} from './dto';
import { ReminderValidationError } from './errors';
import {
  countReminders,
  deleteReminderById,
  deleteRemindersByUserId,
  findDueReminders,
  findReminderById,
  findRemindersByUserId,
  insertReminder,
  updateReminderDue,
} from './repository';
import {
  addReminderInputSchema,
  changeReminderDueInputSchema,
  findDueRemindersInputSchema,
  findReminderInputSchema,
  findRemindersOfInputSchema,
} from './schema';

/** Returns the input as Zod accepts it, or throws {@link ReminderValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ReminderValidationError(parsed.error);
  return parsed.data;
}

/**
 * Stores a new reminder.
 *
 * @param db The connection.
 * @param input The reminder.
 * @returns The stored reminder, with its number.
 */
export async function addReminder(db: Prisma.TransactionClient, input: AddReminderInput): Promise<Reminder> {
  return insertReminder(db, validate(addReminderInputSchema, input));
}

/**
 * Reads one reminder.
 *
 * @param db The connection.
 * @param input Its number.
 * @returns The reminder, or undefined.
 */
export async function getReminder(
  db: Prisma.TransactionClient,
  input: FindReminderInput,
): Promise<Reminder | undefined> {
  const { id } = validate(findReminderInputSchema, input);
  return findReminderById(db, id);
}

/**
 * Lists the reminders of a person.
 *
 * @param db The connection.
 * @param input The person.
 * @returns The reminders, soonest first.
 */
export async function getRemindersOf(db: Prisma.TransactionClient, input: FindRemindersOfInput): Promise<Reminder[]> {
  const { userId } = validate(findRemindersOfInputSchema, input);
  return findRemindersByUserId(db, userId);
}

/**
 * Lists the reminders whose time has come.
 *
 * @param db The connection.
 * @param input The time, and the most reminders to return.
 * @returns The reminders, longest overdue first.
 */
export async function getDueReminders(
  db: Prisma.TransactionClient,
  input: FindDueRemindersInput,
): Promise<Reminder[]> {
  const { now, limit } = validate(findDueRemindersInputSchema, input);
  return findDueReminders(db, now, limit);
}

/**
 * Changes when a reminder comes next. When it first came stays as it is.
 *
 * @param db The connection.
 * @param input Its number and the new time.
 * @returns Whether there is such a reminder.
 */
export async function changeReminderDue(
  db: Prisma.TransactionClient,
  input: ChangeReminderDueInput,
): Promise<boolean> {
  const { id, dueAt } = validate(changeReminderDueInputSchema, input);
  return (await updateReminderDue(db, id, dueAt)) > 0;
}

/**
 * Removes a reminder.
 *
 * @param db The connection.
 * @param input Its number.
 * @returns Whether there was one.
 */
export async function removeReminder(db: Prisma.TransactionClient, input: FindReminderInput): Promise<boolean> {
  const { id } = validate(findReminderInputSchema, input);
  return (await deleteReminderById(db, id)) > 0;
}

/**
 * Removes all reminders of a person.
 *
 * @param db The connection.
 * @param input The person.
 * @returns How many were removed.
 */
export async function removeRemindersOf(db: Prisma.TransactionClient, input: FindRemindersOfInput): Promise<number> {
  const { userId } = validate(findRemindersOfInputSchema, input);
  return deleteRemindersByUserId(db, userId);
}

/**
 * Says how many reminders are stored.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function getReminderCount(db: Prisma.TransactionClient): Promise<number> {
  return countReminders(db);
}
