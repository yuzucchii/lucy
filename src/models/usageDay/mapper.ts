import type { UsageDay } from './domain';
import type { UsageDayPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type.
 *
 * @param row The row.
 * @returns The usage.
 */
export function toUsageDay(row: UsageDayPrismaModel): UsageDay {
  return {
    userId: row.user_id,
    day: row.day,
    questions: row.questions,
    promptTokens: Number(row.prompt_tokens),
    completionTokens: Number(row.completion_tokens),
  };
}
