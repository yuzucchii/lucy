import { z } from 'zod';

// A Discord snowflake in decimal, small enough for SQLite's signed 64-bit integer.
const snowflake = z
  .string()
  .refine(
    (value: string) => /^\d{1,19}$/.test(value) && BigInt(value) <= 9223372036854775807n,
    'Expected a Discord snowflake',
  );

/** Validates {@link SaveChannelSyncInput}. */
export const saveChannelSyncInputSchema = z.strictObject({
  channelId: snowflake,
  newestId: snowflake,
  oldestId: snowflake,
  reachedStart: z.boolean(),
});

/** Validates {@link UpdateChannelSyncInput}. */
export const updateChannelSyncInputSchema = z.strictObject({
  channelId: snowflake,
  newestId: snowflake.optional(),
  oldestId: snowflake.optional(),
  reachedStart: z.boolean().optional(),
});

/** Validates {@link FindChannelSyncInput}. */
export const findChannelSyncInputSchema = z.strictObject({ channelId: snowflake });

/** Validates {@link AdvanceChannelSyncInput}. */
export const advanceChannelSyncInputSchema = z.strictObject({ channelId: snowflake, messageId: snowflake });

/** Validates {@link RemoveChannelSyncsInput}. */
export const removeChannelSyncsInputSchema = z.strictObject({ channelIds: z.array(snowflake) });
