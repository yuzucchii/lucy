import { Prisma } from '../../generated/prisma/client';
import { toMessage } from '../message/mapper';
import type { MessageFts, MessageFtsWithMessage } from './domain';
import type { MessageMatchFilter } from './dto';
import { MessageFtsDataError } from './errors';
import { toMessageFts } from './mapper';
import { messageFtsCountRowSchema, messageFtsIdRowSchema } from './schema';

/** Validates one raw row of a search and takes its id. */
function idFromRow(row: unknown): string {
  const parsed = messageFtsIdRowSchema.safeParse(row);
  if (!parsed.success) throw new MessageFtsDataError(parsed.error);
  return parsed.data.id;
}

/**
 * Searches the messages of some channels of a server, newest first.
 *
 * @param db The connection.
 * @param match The query, in the syntax of FTS5.
 * @param guildId The server.
 * @param channelIds The channels that may be returned.
 * @param limit The most ids to read.
 * @param filter What else has to fit.
 * @returns The ids of the matching messages.
 */
export async function matchMessageIds(
  db: Prisma.TransactionClient,
  match: string,
  guildId: string,
  channelIds: readonly string[],
  limit: number,
  { authorIds, afterId, beforeId }: MessageMatchFilter = {},
): Promise<string[]> {
  // The `+` has the ids of the author looked up for each match. Asking the index for each id of a busy author instead
  // takes a hundred times as long.
  const byAuthor =
    authorIds === undefined
      ? Prisma.empty
      : Prisma.sql`AND +f.rowid IN (
          SELECT id FROM messages WHERE author_id IN (SELECT value FROM json_each(${JSON.stringify(authorIds)})))`;
  const newer = afterId === undefined ? Prisma.empty : Prisma.sql`AND f.rowid > CAST(${afterId} AS INTEGER)`;
  const older = beforeId === undefined ? Prisma.empty : Prisma.sql`AND f.rowid < CAST(${beforeId} AS INTEGER)`;
  // CROSS JOIN keeps the index as the outer loop.
  const rows: unknown[] = await db.$queryRaw`
    SELECT CAST(m.id AS TEXT) AS id FROM messages_fts f CROSS JOIN messages m ON m.id = f.rowid
    WHERE messages_fts MATCH ${match} AND m.guild_id = ${guildId}
      AND m.channel_id IN (SELECT value FROM json_each(${JSON.stringify(channelIds)}))
      ${byAuthor} ${newer} ${older}
    ORDER BY f.rowid DESC LIMIT ${limit}`;
  return rows.map(idFromRow);
}

/**
 * Counts the messages that match a query, of every server, without going past a cap.
 *
 * @param db The connection.
 * @param match The query, in the syntax of FTS5.
 * @param cap Where counting stops.
 * @returns The number of matches, at most the cap.
 */
export async function countMessageFtsMatches(
  db: Prisma.TransactionClient,
  match: string,
  cap: number,
): Promise<number> {
  const rows: unknown[] = await db.$queryRaw`
    SELECT count(*) AS n FROM (SELECT 1 FROM messages_fts WHERE messages_fts MATCH ${match} LIMIT ${cap})`;
  const parsed = messageFtsCountRowSchema.safeParse(rows[0]);
  if (!parsed.success) throw new MessageFtsDataError(parsed.error);
  return Number(parsed.data.n);
}

/**
 * Reads one entry.
 *
 * @param db The connection.
 * @param rowid The id of the message.
 * @returns The entry, or undefined.
 */
export async function findMessageFtsByRowid(
  db: Prisma.TransactionClient,
  rowid: string,
): Promise<MessageFts | undefined> {
  const row = await db.messages_fts.findUnique({ where: { rowid: BigInt(rowid) } });
  return row ? toMessageFts(row) : undefined;
}

/**
 * Counts the entries. FTS5 counts the rows of `messages`.
 *
 * @param db The connection.
 * @returns The number of entries.
 */
export async function countMessageFts(db: Prisma.TransactionClient): Promise<number> {
  return db.messages_fts.count();
}

/**
 * Loads the message behind an entry.
 *
 * @param db The connection.
 * @param messageFts The entry.
 * @returns The entry with its message.
 */
export async function loadMessageFtsMessage(
  db: Prisma.TransactionClient,
  messageFts: MessageFts,
): Promise<MessageFtsWithMessage> {
  const row = await db.messages.findUnique({ where: { id: BigInt(messageFts.rowid) } });
  return { ...messageFts, message: { loaded: true, value: row ? toMessage(row) : undefined } };
}
