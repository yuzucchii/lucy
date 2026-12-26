import { z } from 'zod';

const userId = z.string().regex(/^\d{1,20}$/, 'Expected a Discord snowflake');
const time = z.number().int();

/** Validates {@link RecordProfileOptOutInput}. */
export const recordProfileOptOutInputSchema = z.strictObject({ userId, optedOutAt: time });

/** Validates {@link FindProfileOptOutInput}. */
export const findProfileOptOutInputSchema = z.strictObject({ userId });
