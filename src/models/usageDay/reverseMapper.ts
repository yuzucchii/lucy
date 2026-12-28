import type { UsageDay } from './domain';
import type { UsageDayPrismaModel } from './prisma';

/**
 * Maps a person's usage back to the row it is stored as.
 *
 * @param usage The usage.
 * @returns The row.
 */
export function toUsageDayPrisma(usage: UsageDay): UsageDayPrismaModel {
  return {
    user_id: usage.userId,
    day: usage.day,
    questions: usage.questions,
    prompt_tokens: BigInt(usage.promptTokens),
    completion_tokens: BigInt(usage.completionTokens),
  };
}
