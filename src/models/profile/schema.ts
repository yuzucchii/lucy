import { z } from 'zod';

const userId = z.string().regex(/^\d{1,20}$/, 'Expected a Discord snowflake');
const time = z.number().int();
const detailCount = z.number().int().nonnegative();

/** Validates {@link SaveProfileInput}. */
export const saveProfileInputSchema = z.strictObject({ userId, updatedAt: time, detailCount });

/** Validates {@link RemoveProfileInput}. */
export const removeProfileInputSchema = z.strictObject({ userId });
