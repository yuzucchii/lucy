import type { Prisma } from '../../generated/prisma/client';
import { toMessage } from '../message/mapper';
import type { MessageFtsDocsize, MessageFtsDocsizeWithMessage } from './domain';
import { toMessageFtsDocsize } from './mapper';

/**
 * Reads one entry.
 *
 * @param db The connection.
 * @param id The id of the message.
 * @returns The entry, or undefined.
 */
export async function findMessageFtsDocsizeById(
  db: Prisma.TransactionClient,
  id: string,
): Promise<MessageFtsDocsize | undefined> {
  const row = await db.messages_fts_docsize.findUnique({ where: { id: BigInt(id) } });
  return row ? toMessageFtsDocsize(row) : undefined;
}

/**
 * Reads the first entries.
 *
 * @param db The connection.
 * @param limit The most entries to read.
 * @returns The entries, by ascending id.
 */
export async function findMessageFtsDocsizes(
  db: Prisma.TransactionClient,
  limit: number,
): Promise<MessageFtsDocsize[]> {
  const rows = await db.messages_fts_docsize.findMany({ orderBy: { id: 'asc' }, take: limit });
  return rows.map(toMessageFtsDocsize);
}

/**
 * Counts the entries, which is the number of indexed messages.
 *
 * @param db The connection.
 * @returns The number of entries.
 */
export async function countMessageFtsDocsizes(db: Prisma.TransactionClient): Promise<number> {
  return db.messages_fts_docsize.count();
}

/**
 * Loads the message an entry measures.
 *
 * @param db The connection.
 * @param docsize The entry.
 * @returns The entry with its message.
 */
export async function loadMessageFtsDocsizeMessage(
  db: Prisma.TransactionClient,
  docsize: MessageFtsDocsize,
): Promise<MessageFtsDocsizeWithMessage> {
  const row = await db.messages.findUnique({ where: { id: BigInt(docsize.id) } });
  return { ...docsize, message: { loaded: true, value: row ? toMessage(row) : undefined } };
}
