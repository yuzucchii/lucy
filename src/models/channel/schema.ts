import { z } from 'zod';

// A Discord snowflake in decimal, small enough for SQLite's signed 64-bit integer.
const snowflake = z
  .string()
  .refine(
    (value: string) => /^\d{1,19}$/.test(value) && BigInt(value) <= 9223372036854775807n,
    'Expected a Discord snowflake',
  );
const limit = z.number().int().positive();

/** Validates {@link SaveChannelInput}. */
export const saveChannelInputSchema = z.strictObject({
  id: snowflake,
  guildId: snowflake,
  threadParentId: snowflake.nullable(),
  privateThread: z.boolean(),
});

/** Validates {@link FindChannelInput}. */
export const findChannelInputSchema = z.strictObject({ id: snowflake });

/** Validates {@link FindChannelsByGuildInput}. */
export const findChannelsByGuildInputSchema = z.strictObject({ guildId: snowflake });

/** Validates {@link RemoveChannelsInput}. */
export const removeChannelsInputSchema = z.strictObject({ ids: z.array(snowflake) });

/** Validates {@link FindChannelWithMessagesInput}. */
export const findChannelWithMessagesInputSchema = z.strictObject({ id: snowflake, limit });
