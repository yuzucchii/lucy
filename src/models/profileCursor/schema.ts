import { z } from 'zod';

const channelId = z.string().regex(/^\d{1,20}$/, 'Expected a Discord snowflake');
// Stored as SQLite's signed 64-bit integer, which not every number of up to 20 digits fits.
const messageId = z
  .string()
  .refine(
    (value: string) => /^\d{1,20}$/.test(value) && BigInt(value) <= 9223372036854775807n,
    'Expected a Discord snowflake',
  );

/** Validates {@link SaveProfileCursorInput}. */
export const saveProfileCursorInputSchema = z.strictObject({ channelId, messageId });

/** Validates {@link FindProfileCursorInput}. */
export const findProfileCursorInputSchema = z.strictObject({ channelId });
