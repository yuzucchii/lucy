import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { QuestionCount, UsageDay, UsageTotal } from './domain';
import type {
  AddUsageTokensInput,
  CountQuestionInput,
  FindUsageInput,
  FindUsageSinceInput,
  FindUsageTotalInput,
  RemoveUsageInput,
} from './dto';
import { UsageDayValidationError } from './errors';
import {
  addToUsageDay,
  countUsageDays,
  deleteUsageDaysByUserId,
  findUsageDay,
  findUsageDaysSince,
  findUsageTotalByUserId,
  incrementQuestions,
} from './repository';
import {
  addUsageTokensInputSchema,
  countQuestionInputSchema,
  findUsageInputSchema,
  findUsageSinceInputSchema,
  findUsageTotalInputSchema,
  removeUsageInputSchema,
} from './schema';

/** Returns the input as Zod accepts it, or throws {@link UsageDayValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new UsageDayValidationError(parsed.error);
  return parsed.data;
}

/**
 * Counts a question, unless the person has reached their limit for the day.
 *
 * @param db The connection.
 * @param input The person, the day and the limit.
 * @returns Whether it was counted, and how many are counted now.
 */
export async function countQuestion(db: Prisma.TransactionClient, input: CountQuestionInput): Promise<QuestionCount> {
  const { userId, day, limit } = validate(countQuestionInputSchema, input);
  const questions = await incrementQuestions(db, userId, day, limit);
  if (questions !== undefined) return { counted: true, questions };
  return { counted: false, questions: (await findUsageDay(db, userId, day))?.questions ?? 0 };
}

/**
 * Adds the tokens of a model call to a person's day, also when nothing of that day is stored yet.
 *
 * @param db The connection.
 * @param input The person, the day and the tokens.
 * @returns Once they are stored.
 */
export async function addUsageTokens(db: Prisma.TransactionClient, input: AddUsageTokensInput): Promise<void> {
  await addToUsageDay(db, { ...validate(addUsageTokensInputSchema, input), questions: 0 });
}

/**
 * Reads what a person used on a day.
 *
 * @param db The connection.
 * @param input The person and the day.
 * @returns The usage, or undefined when there was none.
 */
export async function getUsageOf(db: Prisma.TransactionClient, input: FindUsageInput): Promise<UsageDay | undefined> {
  const { userId, day } = validate(findUsageInputSchema, input);
  return findUsageDay(db, userId, day);
}

/**
 * Lists what everybody used from a day on, that day included.
 *
 * @param db The connection.
 * @param input The first day.
 * @returns The usage, by day and then by person.
 */
export async function getUsageSince(db: Prisma.TransactionClient, input: FindUsageSinceInput): Promise<UsageDay[]> {
  const { day } = validate(findUsageSinceInputSchema, input);
  return findUsageDaysSince(db, day);
}

/**
 * Adds up what a person used on all stored days.
 *
 * @param db The connection.
 * @param input The person.
 * @returns The total, or undefined when no day of theirs is stored.
 */
export async function getUsageTotalOf(
  db: Prisma.TransactionClient,
  input: FindUsageTotalInput,
): Promise<UsageTotal | undefined> {
  const { userId } = validate(findUsageTotalInputSchema, input);
  return findUsageTotalByUserId(db, userId);
}

/**
 * Forgets what was counted for a person.
 *
 * @param db The connection.
 * @param input The person and, unless all days are meant, the day before which it is forgotten.
 * @returns How many days were removed.
 */
export async function removeUsageOf(db: Prisma.TransactionClient, input: RemoveUsageInput): Promise<number> {
  const { userId, before } = validate(removeUsageInputSchema, input);
  return deleteUsageDaysByUserId(db, userId, before);
}

/**
 * Says how many days are stored, each person's counted for itself.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function getUsageDayCount(db: Prisma.TransactionClient): Promise<number> {
  return countUsageDays(db);
}
