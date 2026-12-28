import { z } from 'zod';

/** The largest rowid SQLite can hold. */
const MAX_ROWID = 9_223_372_036_854_775_807n;

const rowid = z
  .string()
  // `abort`: the check below cannot read anything but digits.
  .regex(/^\d{1,19}$/, { abort: true })
  .refine((value: string) =>BigInt(value) <= MAX_ROWID, 'Larger than a rowid can be');
const match = z.string().min(1);
const discordId = z.string().min(1);
const limit = z.number().int().positive();

/** A row of a full-text search returned by raw SQL. */
export const messageFtsIdRowSchema = z.strictObject({ id: rowid });

/** A row of a count returned by raw SQL. */
export const messageFtsCountRowSchema = z.strictObject({ n: z.bigint().nonnegative() });

/** Validates {@link SearchMessageIdsInput}. */
export const searchMessageIdsInputSchema = z.strictObject({
  match,
  guildId: discordId,
  channelIds: z.array(discordId),
  authorIds: z.array(discordId).optional(),
  afterId: rowid.optional(),
  beforeId: rowid.optional(),
  limit,
});

/** Validates {@link CountMessageMatchesInput}. */
export const countMessageMatchesInputSchema = z.strictObject({ match, cap: limit });

/** Validates {@link FindMessageFtsInput}. */
export const findMessageFtsInputSchema = z.strictObject({ rowid });
