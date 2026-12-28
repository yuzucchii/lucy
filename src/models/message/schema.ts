import { z } from 'zod';

// A Discord snowflake in decimal, small enough for SQLite's signed 64-bit integer.
const snowflake = z
  .string()
  .refine(
    (value: string) => /^\d{1,19}$/.test(value) && BigInt(value) <= 9223372036854775807n,
    'Expected a Discord snowflake',
  );
const text = z.string();
const time = z.number().int();
const limit = z.number().int().positive();

/** Validates the `attachments` column, which holds JSON. */
export const messageAttachmentsSchema = z.array(z.strictObject({ name: z.string(), url: z.string() }));

/** A row of `messages` returned by raw SQL, which selects the id as text. */
export const messageRowSchema = z.strictObject({
  id: snowflake,
  guild_id: text,
  channel_id: text,
  author_id: text,
  author_name: text,
  content: text,
  attachments: text,
  extra_text: text,
  search_text: text,
  created_at: time,
  edited_at: time.nullable(),
  bot_exchange: z.number().int(),
});

/** The id of a row of `messages`, returned by raw SQL as text. */
export const messageIdRowSchema = z.strictObject({ id: snowflake });

/** Someone's name in `messages`, returned by raw SQL. */
export const messageAuthorNameRowSchema = z.strictObject({ author_id: text, author_name: text, latest_id: snowflake });

/** Validates {@link SaveMessageInput}. */
export const saveMessageInputSchema = z.strictObject({
  id: snowflake,
  guildId: snowflake,
  channelId: snowflake,
  authorId: snowflake,
  authorName: text,
  content: text,
  attachments: messageAttachmentsSchema,
  extraText: text,
  createdAt: time,
  editedAt: time.nullable(),
  botExchange: z.boolean(),
});

/** Validates a list of {@link SaveMessageInput}. */
export const saveMessageInputsSchema = z.array(saveMessageInputSchema);

/** Validates {@link FindMessageInput}. */
export const findMessageInputSchema = z.strictObject({ id: snowflake });

/** Validates {@link FindMessagesInput}. */
export const findMessagesInputSchema = z.strictObject({ ids: z.array(snowflake) });

/** Validates {@link FindRecentMessagesInput}. */
export const findRecentMessagesInputSchema = z.strictObject({ channelId: snowflake, limit });

/** Validates {@link FindMessagesAroundInput}. */
export const findMessagesAroundInputSchema = z.strictObject({
  id: snowflake,
  before: z.number().int().nonnegative(),
  after: z.number().int().nonnegative(),
});

/** Validates {@link ListMessagesInput}. */
export const listMessagesInputSchema = z.strictObject({
  channelIds: z.array(snowflake),
  authorIds: z.array(snowflake).optional(),
  afterId: snowflake.optional(),
  beforeId: snowflake.optional(),
  excludeIds: z.array(snowflake).optional(),
  earliest: z.boolean().optional(),
  limit,
});

/** Validates {@link FindMessageAuthorNamesInput}. */
export const findMessageAuthorNamesInputSchema = z.strictObject({ channelIds: z.array(snowflake) });

/** Validates {@link FindMessageIdsOfAuthorInput}. */
export const findMessageIdsOfAuthorInputSchema = z.strictObject({ authorId: snowflake, limit });

/** Validates {@link CountMessagesOfAuthorInput}. */
export const countMessagesOfAuthorInputSchema = z.strictObject({ authorId: snowflake, guildId: snowflake.optional() });

/** Validates {@link RemoveMessagesInput}. */
export const removeMessagesInputSchema = z.strictObject({ ids: z.array(snowflake) });

/** Validates {@link RemoveChannelMessagesInput}. */
export const removeChannelMessagesInputSchema = z.strictObject({ channelIds: z.array(snowflake) });
