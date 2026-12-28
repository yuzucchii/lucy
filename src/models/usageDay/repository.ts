import type { Prisma } from '../../generated/prisma/client';
import type { UsageDay, UsageTotal } from './domain';
import { UsageDayDataError } from './errors';
import { toUsageDay } from './mapper';
import type { UsageDayPrismaModel } from './prisma';
import { toUsageDayPrisma } from './reverseMapper';
import { questionsRowsSchema } from './schema';

/**
 * Counts one more question while fewer than a limit are counted. Looking and counting are one statement, so that
 * nothing can come between them.
 *
 * @param db The connection.
 * @param userId The person.
 * @param day The day.
 * @param limit The most questions to count; null for no limit.
 * @returns How many are counted now, or undefined when the limit was reached and nothing was written.
 */
export async function incrementQuestions(
  db: Prisma.TransactionClient,
  userId: string,
  day: string,
  limit: number | null,
): Promise<number | undefined> {
  // The first question is an insert, which a limit of 0 has to stop as well.
  const rows: unknown = await db.$queryRaw`
    INSERT INTO usage_days (user_id, day, questions, prompt_tokens, completion_tokens)
    SELECT ${userId}, ${day}, 1, 0, 0 WHERE ${limit} IS NULL OR ${limit} > 0
    ON CONFLICT (user_id, day) DO UPDATE SET questions = questions + 1
    WHERE ${limit} IS NULL OR questions < ${limit}
    RETURNING questions`;
  const parsed = questionsRowsSchema.safeParse(rows);
  if (!parsed.success) throw new UsageDayDataError(parsed.error);
  return parsed.data[0]?.questions;
}

/**
 * Adds to the counters of a person's day, which starts with these when there is none yet.
 *
 * @param db The connection.
 * @param usage The person, the day and what to add.
 * @returns Once it is written.
 */
export async function addToUsageDay(db: Prisma.TransactionClient, usage: UsageDay): Promise<void> {
  const row = toUsageDayPrisma(usage);
  const { user_id, day, questions, prompt_tokens, completion_tokens } = row;
  await db.usage_days.upsert({
    where: { user_id_day: { user_id, day } },
    create: row,
    update: {
      questions: { increment: questions },
      prompt_tokens: { increment: prompt_tokens },
      completion_tokens: { increment: completion_tokens },
    },
  });
}

/**
 * Reads what a person used on a day.
 *
 * @param db The connection.
 * @param userId The person.
 * @param day The day.
 * @returns The usage, or undefined when there was none.
 */
export async function findUsageDay(
  db: Prisma.TransactionClient,
  userId: string,
  day: string,
): Promise<UsageDay | undefined> {
  const row = await db.usage_days.findUnique({ where: { user_id_day: { user_id: userId, day } } });
  return row ? toUsageDay(row) : undefined;
}

/**
 * Reads what everybody used from a day on.
 *
 * @param db The connection.
 * @param day The first day.
 * @returns The usage, by day and then by person.
 */
export async function findUsageDaysSince(db: Prisma.TransactionClient, day: string): Promise<UsageDay[]> {
  const rows = await db.usage_days.findMany({
    where: { day: { gte: day } },
    orderBy: [{ day: 'asc' }, { user_id: 'asc' }],
  });
  return rows.map((row: UsageDayPrismaModel): UsageDay => toUsageDay(row));
}

/**
 * Adds up what a person used on all stored days.
 *
 * @param db The connection.
 * @param userId The person.
 * @returns The total, or undefined when no day of theirs is stored.
 */
export async function findUsageTotalByUserId(
  db: Prisma.TransactionClient,
  userId: string,
): Promise<UsageTotal | undefined> {
  const { _sum, _min } = await db.usage_days.aggregate({
    where: { user_id: userId },
    _sum: { questions: true },
    _min: { day: true },
  });
  return _min.day === null ? undefined : { questions: _sum.questions ?? 0, firstDay: _min.day };
}

/**
 * Removes what was counted for a person.
 *
 * @param db The connection.
 * @param userId The person.
 * @param before Only the days before this one are removed; all days when absent.
 * @returns How many days were removed.
 */
export async function deleteUsageDaysByUserId(
  db: Prisma.TransactionClient,
  userId: string,
  before?: string,
): Promise<number> {
  const { count } = await db.usage_days.deleteMany({
    where: { user_id: userId, ...(before === undefined ? {} : { day: { lt: before } }) },
  });
  return count;
}

/**
 * Counts the stored days of all people.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function countUsageDays(db: Prisma.TransactionClient): Promise<number> {
  return db.usage_days.count();
}
