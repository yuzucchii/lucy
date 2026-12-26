import { z } from 'zod';

// A Discord snowflake in decimal, small enough for SQLite's signed 64-bit integer.
const snowflake = z
  .string()
  .refine(
    (value: string) => /^\d{1,19}$/.test(value) && BigInt(value) <= 9223372036854775807n,
    'Expected a Discord snowflake',
  );

/** A row of `deleted_messages` returned by raw SQL, which selects the id as text. */
export const deletedMessageRowSchema = z.strictObject({ id: snowflake });

/** Validates {@link RememberDeletedMessagesInput}. */
export const rememberDeletedMessagesInputSchema = z.strictObject({ ids: z.array(snowflake) });

/** Validates {@link FindDeletedMessagesInput}. */
export const findDeletedMessagesInputSchema = z.strictObject({ ids: z.array(snowflake) });

/** Validates {@link FindDeletedMessageInput}. */
export const findDeletedMessageInputSchema = z.strictObject({ id: snowflake });
