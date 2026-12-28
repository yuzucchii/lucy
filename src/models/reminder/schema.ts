import { z } from 'zod';
import { REPEATS } from './domain';

const snowflake = z.string().regex(/^\d{1,20}$/, 'Expected a Discord snowflake');
const time = z.number().int();
const id = z.number().int().positive();

/** Whether this machine can reckon in a time zone. Intl throws for a name it does not know. */
function isTimeZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/** Validates {@link Repeat}. */
export const repeatSchema = z.enum(REPEATS);

/** Validates {@link AddReminderInput}. */
export const addReminderInputSchema = z.strictObject({
  userId: snowflake,
  guildId: snowflake,
  channelId: snowflake,
  messageId: snowflake.nullable(),
  text: z.string().regex(/\S/, 'Expected some text'),
  dueAt: time,
  repeat: repeatSchema,
  timeZone: z.string().refine(isTimeZone, 'Expected a time zone such as Europe/Berlin'),
  private: z.boolean(),
  createdAt: time,
});

/** Validates {@link FindReminderInput}. */
export const findReminderInputSchema = z.strictObject({ id });

/** Validates {@link FindRemindersOfInput}. */
export const findRemindersOfInputSchema = z.strictObject({ userId: snowflake });

/** Validates {@link FindDueRemindersInput}. */
export const findDueRemindersInputSchema = z.strictObject({ now: time, limit: z.number().int().positive() });

/** Validates {@link ChangeReminderDueInput}. */
export const changeReminderDueInputSchema = z.strictObject({ id, dueAt: time });
