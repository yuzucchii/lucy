import type { Reminder } from './domain';

/** A new reminder. The database numbers it, and the time it is due is its first one. */
export type AddReminderInput = Omit<Reminder, 'id' | 'firstDueAt'>;

/** One reminder by its number. */
export interface FindReminderInput {
  /** The reminder's number. */
  readonly id: number;
}

/** The reminders of one person. */
export interface FindRemindersOfInput {
  /** The person's snowflake. */
  readonly userId: string;
}

/** The reminders whose time has come. */
export interface FindDueRemindersInput {
  /** The time to compare with, in milliseconds since 1970. */
  readonly now: number;
  /** The most reminders to return. */
  readonly limit: number;
}

/** A new time for a reminder. */
export interface ChangeReminderDueInput {
  /** The reminder's number. */
  readonly id: number;
  /** When it comes next, in milliseconds since 1970. */
  readonly dueAt: number;
}
