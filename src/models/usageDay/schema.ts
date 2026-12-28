import { z } from 'zod';

const userId = z.string().regex(/^\d{1,20}$/, 'Expected a Discord snowflake');
const day = z.iso.date('Expected a day as YYYY-MM-DD');
const amount = z.number().int().nonnegative();

/** What counting a question returns by raw SQL: the new count, or no row when nothing was written. */
export const questionsRowsSchema = z.array(z.strictObject({ questions: z.number().int() })).max(1);

/** Validates {@link CountQuestionInput}. */
export const countQuestionInputSchema = z.strictObject({ userId, day, limit: amount.nullable() });

/** Validates {@link AddUsageTokensInput}. */
export const addUsageTokensInputSchema = z.strictObject({
  userId,
  day,
  promptTokens: amount,
  completionTokens: amount,
});

/** Validates {@link FindUsageInput}. */
export const findUsageInputSchema = z.strictObject({ userId, day });

/** Validates {@link FindUsageSinceInput}. */
export const findUsageSinceInputSchema = z.strictObject({ day });

/** Validates {@link FindUsageTotalInput}. */
export const findUsageTotalInputSchema = z.strictObject({ userId });

/** Validates {@link RemoveUsageInput}. */
export const removeUsageInputSchema = z.strictObject({ userId, before: day.optional() });
