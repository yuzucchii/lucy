import { Prisma } from '../../generated/prisma/client';
import { toChannel } from '../channel/mapper';
import { toDeletedMessage } from '../deletedMessage/mapper';
import { toMessageFts } from '../messageFts/mapper';
import { toMessageFtsDocsize } from '../messageFtsDocsize/mapper';
import type {
  Message,
  MessageAuthorName,
  MessageWithChannel,
  MessageWithDeletion,
  MessageWithDocsize,
  MessageWithFts,
} from './domain';
import type { ListMessagesInput } from './dto';
import { MessageDataError } from './errors';
import { toMessage } from './mapper';
import { toMessagePrisma } from './reverseMapper';
import { messageAuthorNameRowSchema, messageIdRowSchema, messageRowSchema } from './schema';

/** Validates one raw row and maps it. */
function fromRow(row: unknown): Message {
  const parsed = messageRowSchema.safeParse(row);
  if (!parsed.success) throw new MessageDataError(parsed.error);
  const { id, created_at, edited_at } = parsed.data;
  return toMessage({
    ...parsed.data,
    id: BigInt(id),
    created_at: BigInt(created_at),
    edited_at: edited_at === null ? null : BigInt(edited_at),
  });
}

/** Validates one raw row that holds an id only. */
function idFromRow(row: unknown): string {
  const parsed = messageIdRowSchema.safeParse(row);
  if (!parsed.success) throw new MessageDataError(parsed.error);
  return parsed.data.id;
}

/** Validates one raw row that holds a name of an author. */
function authorNameFromRow(row: unknown): MessageAuthorName {
  const parsed = messageAuthorNameRowSchema.safeParse(row);
  if (!parsed.success) throw new MessageDataError(parsed.error);
  const { author_id: authorId, author_name: authorName, latest_id: latestId } = parsed.data;
  return { authorId, authorName, latestId };
}

/** The row of a message as it can be written in JSON, which has no bigint. */
function toJsonRow(message: Message): Record<string, string | number | null> {
  const row = toMessagePrisma(message);
  return {
    ...row,
    id: row.id.toString(),
    created_at: Number(row.created_at),
    edited_at: row.edited_at === null ? null : Number(row.edited_at),
  };
}

/**
 * Reads one message.
 *
 * @param db The connection.
 * @param id The message's snowflake.
 * @returns The message, or undefined.
 */
export async function findMessageById(db: Prisma.TransactionClient, id: string): Promise<Message | undefined> {
  const row = await db.messages.findUnique({ where: { id: BigInt(id) } });
  return row ? toMessage(row) : undefined;
}

/**
 * Reads the stored messages among those asked for.
 *
 * @param db The connection.
 * @param ids The snowflakes to look for.
 * @returns The stored ones, by ascending id.
 */
export async function findMessagesByIds(db: Prisma.TransactionClient, ids: readonly string[]): Promise<Message[]> {
  // One JSON parameter, so that any number of ids stays within SQLite's limit on parameters.
  const rows: unknown[] = await db.$queryRaw`
    SELECT CAST(id AS TEXT) AS id, guild_id, channel_id, author_id, author_name, content, attachments, extra_text,
      search_text, created_at, edited_at, bot_exchange
    FROM messages
    WHERE messages.id IN (SELECT CAST(value AS INTEGER) FROM json_each(${JSON.stringify(ids)}))
    ORDER BY messages.id`;
  return rows.map(fromRow);
}

/**
 * Reads the latest messages of a channel.
 *
 * @param db The connection.
 * @param channelId The channel.
 * @param limit The most messages to read.
 * @returns The messages, oldest first.
 */
export async function findRecentMessagesByChannel(
  db: Prisma.TransactionClient,
  channelId: string,
  limit: number,
): Promise<Message[]> {
  const rows = await db.messages.findMany({ where: { channel_id: channelId }, orderBy: { id: 'desc' }, take: limit });
  return rows.reverse().map(toMessage);
}

/**
 * Reads the messages of a channel around one of its messages.
 *
 * @param db The connection.
 * @param message The message in the middle.
 * @param before The most earlier messages to read.
 * @param after The most later messages to read.
 * @returns The messages and the one in the middle, oldest first.
 */
export async function findMessagesAround(
  db: Prisma.TransactionClient,
  message: Message,
  before: number,
  after: number,
): Promise<Message[]> {
  const id = BigInt(message.id);
  const channel_id = message.channelId;
  const earlier = await db.messages.findMany({
    where: { channel_id, id: { lt: id } },
    orderBy: { id: 'desc' },
    take: before,
  });
  const later = await db.messages.findMany({
    where: { channel_id, id: { gt: id } },
    orderBy: { id: 'asc' },
    take: after,
  });
  return [...earlier.reverse().map(toMessage), message, ...later.map(toMessage)];
}

/**
 * Reads the latest messages of some channels that fit a filter, or the earliest.
 *
 * @param db The connection.
 * @param filter The channels, what else has to fit, and the most messages to read.
 * @returns The messages, oldest first.
 */
export async function findLatestMessages(db: Prisma.TransactionClient, filter: ListMessagesInput): Promise<Message[]> {
  const { channelIds, authorIds, afterId, beforeId, excludeIds, earliest = false, limit } = filter;
  const byAuthor =
    authorIds === undefined
      ? Prisma.empty
      : Prisma.sql`AND author_id IN (SELECT value FROM json_each(${JSON.stringify(authorIds)}))`;
  const newer = afterId === undefined ? Prisma.empty : Prisma.sql`AND id > CAST(${afterId} AS INTEGER)`;
  const older = beforeId === undefined ? Prisma.empty : Prisma.sql`AND id < CAST(${beforeId} AS INTEGER)`;
  const others =
    excludeIds === undefined
      ? Prisma.empty
      : Prisma.sql`AND id NOT IN (SELECT CAST(value AS INTEGER) FROM json_each(${JSON.stringify(excludeIds)}))`;
  // `messages.id` orders by the number; a bare `id` would be the text that is selected.
  const order = earliest ? Prisma.sql`messages.id ASC` : Prisma.sql`messages.id DESC`;
  const rows: unknown[] = await db.$queryRaw`
    SELECT CAST(id AS TEXT) AS id FROM messages
    WHERE channel_id IN (SELECT value FROM json_each(${JSON.stringify(channelIds)})) ${byAuthor} ${newer} ${older}
      ${others}
    ORDER BY ${order} LIMIT ${limit}`;
  return findMessagesByIds(db, rows.map(idFromRow));
}

/**
 * Lists those who wrote in some channels, by each name they had there.
 *
 * @param db The connection.
 * @param channelIds The channels.
 * @returns The names, the one that was used last first.
 */
export async function findMessageAuthorNames(
  db: Prisma.TransactionClient,
  channelIds: readonly string[],
): Promise<MessageAuthorName[]> {
  // All messages are read in the order in which they lie: following an index to each takes three times as long.
  const rows: unknown[] = await db.$queryRaw`
    SELECT author_id, author_name, CAST(max(id) AS TEXT) AS latest_id FROM messages NOT INDEXED
    WHERE channel_id IN (SELECT value FROM json_each(${JSON.stringify(channelIds)}))
    GROUP BY author_id, author_name ORDER BY max(id) DESC`;
  return rows.map(authorNameFromRow);
}

/**
 * Lists the first messages someone wrote, in whatever server.
 *
 * @param db The connection.
 * @param authorId Who wrote them.
 * @param limit The most messages to list.
 * @returns Their ids, ascending.
 */
export async function findMessageIdsByAuthor(
  db: Prisma.TransactionClient,
  authorId: string,
  limit: number,
): Promise<string[]> {
  const rows = await db.messages.findMany({
    where: { author_id: authorId },
    orderBy: { id: 'asc' },
    take: limit,
    select: { id: true },
  });
  return rows.map(({ id }: { id: bigint }): string => id.toString());
}

/**
 * Inserts messages, or updates those already stored. An older version never replaces a newer one.
 *
 * @param db The connection.
 * @param messages The messages.
 * @returns The ids of the rows written.
 */
export async function upsertMessages(db: Prisma.TransactionClient, messages: readonly Message[]): Promise<string[]> {
  // One statement for any number of messages. `OR REPLACE` would skip the triggers that keep the search index.
  // `WHERE true` lets SQLite parse an upsert from a select.
  const rows: unknown[] = await db.$queryRaw`
    INSERT INTO messages (id, guild_id, channel_id, author_id, author_name, content, attachments, extra_text,
      search_text, created_at, edited_at, bot_exchange)
    SELECT CAST(value ->> 'id' AS INTEGER), value ->> 'guild_id', value ->> 'channel_id', value ->> 'author_id',
      value ->> 'author_name', value ->> 'content', value ->> 'attachments', value ->> 'extra_text',
      value ->> 'search_text', value ->> 'created_at', value ->> 'edited_at', value ->> 'bot_exchange'
    FROM json_each(${JSON.stringify(messages.map(toJsonRow))}) WHERE true
    ON CONFLICT (id) DO UPDATE SET
      author_name = excluded.author_name, content = excluded.content, attachments = excluded.attachments,
      extra_text = excluded.extra_text, search_text = excluded.search_text, edited_at = excluded.edited_at,
      bot_exchange = excluded.bot_exchange
    WHERE coalesce(excluded.edited_at, 0) >= coalesce(messages.edited_at, 0)
    RETURNING CAST(id AS TEXT) AS id`;
  return rows.map(idFromRow);
}

/**
 * Removes messages.
 *
 * @param db The connection.
 * @param ids Their snowflakes.
 * @returns How many were removed.
 */
export async function deleteMessagesByIds(db: Prisma.TransactionClient, ids: readonly string[]): Promise<number> {
  return db.$executeRaw`
    DELETE FROM messages WHERE id IN (SELECT CAST(value AS INTEGER) FROM json_each(${JSON.stringify(ids)}))`;
}

/**
 * Removes every message of some channels.
 *
 * @param db The connection.
 * @param channelIds The channels.
 * @returns How many messages were removed.
 */
export async function deleteMessagesByChannelIds(
  db: Prisma.TransactionClient,
  channelIds: readonly string[],
): Promise<number> {
  return db.$executeRaw`
    DELETE FROM messages WHERE channel_id IN (SELECT value FROM json_each(${JSON.stringify(channelIds)}))`;
}

/**
 * Counts the stored messages.
 *
 * @param db The connection.
 * @returns The number of messages.
 */
export async function countMessages(db: Prisma.TransactionClient): Promise<number> {
  return db.messages.count();
}

/**
 * Counts the messages someone wrote.
 *
 * @param db The connection.
 * @param authorId Who wrote them.
 * @param guildId The only server to count in; every server when absent.
 * @returns The number of messages.
 */
export async function countMessagesByAuthor(
  db: Prisma.TransactionClient,
  authorId: string,
  guildId?: string,
): Promise<number> {
  return db.messages.count({ where: { author_id: authorId, ...(guildId === undefined ? {} : { guild_id: guildId }) } });
}

/**
 * Loads the channel of a message.
 *
 * @param db The connection.
 * @param message The message.
 * @returns The message with its channel.
 */
export async function loadMessageChannel(
  db: Prisma.TransactionClient,
  message: Message,
): Promise<MessageWithChannel> {
  const row = await db.channels.findUnique({ where: { id: message.channelId } });
  return { ...message, channel: { loaded: true, value: row ? toChannel(row) : undefined } };
}

/**
 * Loads the full-text index entry of a message. FTS5 answers from `messages` itself, so a stored message always
 * has one; whether it was indexed shows in its size.
 *
 * @param db The connection.
 * @param message The message.
 * @returns The message with its entry.
 */
export async function loadMessageFts(db: Prisma.TransactionClient, message: Message): Promise<MessageWithFts> {
  const row = await db.messages_fts.findUnique({ where: { rowid: BigInt(message.id) } });
  return { ...message, fts: { loaded: true, value: row ? toMessageFts(row) : undefined } };
}

/**
 * Loads what FTS5 recorded about the size of a message.
 *
 * @param db The connection.
 * @param message The message.
 * @returns The message with its size.
 */
export async function loadMessageDocsize(
  db: Prisma.TransactionClient,
  message: Message,
): Promise<MessageWithDocsize> {
  const row = await db.messages_fts_docsize.findUnique({ where: { id: BigInt(message.id) } });
  return { ...message, docsize: { loaded: true, value: row ? toMessageFtsDocsize(row) : undefined } };
}

/**
 * Loads the record that a message was deleted.
 *
 * @param db The connection.
 * @param message The message.
 * @returns The message with its deletion record.
 */
export async function loadMessageDeletion(
  db: Prisma.TransactionClient,
  message: Message,
): Promise<MessageWithDeletion> {
  const row = await db.deleted_messages.findUnique({ where: { id: BigInt(message.id) } });
  return { ...message, deletion: { loaded: true, value: row ? toDeletedMessage(row) : undefined } };
}
