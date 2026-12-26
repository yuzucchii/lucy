import type { Prisma } from '../../generated/prisma/client';
import { toMessage } from '../message/mapper';
import type { DeletedMessage, DeletedMessageWithMessage } from './domain';
import { DeletedMessageDataError } from './errors';
import { toDeletedMessage } from './mapper';
import { toDeletedMessagePrisma } from './reverseMapper';
import { deletedMessageRowSchema } from './schema';

/** Validates one raw row and takes its id. */
function idFromRow(row: unknown): string {
  const parsed = deletedMessageRowSchema.safeParse(row);
  if (!parsed.success) throw new DeletedMessageDataError(parsed.error);
  return parsed.data.id;
}

/**
 * Reads one deleted message.
 *
 * @param db The connection.
 * @param id The message's snowflake.
 * @returns The deleted message, or undefined when it is not known to be deleted.
 */
export async function findDeletedMessageById(
  db: Prisma.TransactionClient,
  id: string,
): Promise<DeletedMessage | undefined> {
  const row = await db.deleted_messages.findUnique({ where: { id: BigInt(id) } });
  return row ? toDeletedMessage(row) : undefined;
}

/**
 * Says which of some messages were deleted.
 *
 * @param db The connection.
 * @param ids The snowflakes to look for.
 * @returns The deleted ones, ascending.
 */
export async function findDeletedMessageIds(
  db: Prisma.TransactionClient,
  ids: readonly string[],
): Promise<string[]> {
  // One JSON parameter, so that any number of ids stays within SQLite's limit on parameters.
  const rows: unknown[] = await db.$queryRaw`
    SELECT CAST(id AS TEXT) AS id FROM deleted_messages
    WHERE deleted_messages.id IN (SELECT CAST(value AS INTEGER) FROM json_each(${JSON.stringify(ids)}))
    ORDER BY deleted_messages.id`;
  return rows.map(idFromRow);
}

/**
 * Remembers deleted messages. Those already remembered are skipped.
 *
 * @param db The connection.
 * @param messages The deleted messages.
 * @returns How many were new.
 */
export async function addDeletedMessages(
  db: Prisma.TransactionClient,
  messages: readonly DeletedMessage[],
): Promise<number> {
  // Prisma cannot skip duplicates on SQLite. JSON has no bigint, so the ids travel as text.
  const ids = messages.map((message: DeletedMessage) => toDeletedMessagePrisma(message).id.toString());
  return db.$executeRaw`
    INSERT OR IGNORE INTO deleted_messages (id)
    SELECT CAST(value AS INTEGER) FROM json_each(${JSON.stringify(ids)})`;
}

/**
 * Loads the stored message a deletion record is about.
 *
 * @param db The connection.
 * @param deletedMessage The deletion record.
 * @returns The record with its message.
 */
export async function loadDeletedMessageMessage(
  db: Prisma.TransactionClient,
  deletedMessage: DeletedMessage,
): Promise<DeletedMessageWithMessage> {
  const row = await db.messages.findUnique({ where: { id: BigInt(deletedMessage.id) } });
  return { ...deletedMessage, message: { loaded: true, value: row ? toMessage(row) : undefined } };
}

/**
 * Counts the remembered deletions.
 *
 * @param db The connection.
 * @returns The number of deleted messages.
 */
export async function countDeletedMessages(db: Prisma.TransactionClient): Promise<number> {
  return db.deleted_messages.count();
}
