// `messages_fts_data` belongs to FTS5: a write would corrupt search, so there are reads only.
import type { Prisma } from '../../generated/prisma/client';
import { findMessageFtsIdxByPage } from '../messageFtsIdx/repository';
import type { MessageFtsData, MessageFtsDataWithIndexEntry } from './domain';
import { toMessageFtsData } from './mapper';

/**
 * Reads one block.
 *
 * @param db The connection.
 * @param id The id of the block.
 * @returns The block, or undefined.
 */
export async function findMessageFtsDataById(
  db: Prisma.TransactionClient,
  id: bigint,
): Promise<MessageFtsData | undefined> {
  const row = await db.messages_fts_data.findUnique({ where: { id } });
  return row ? toMessageFtsData(row) : undefined;
}

/**
 * Reads the blocks by ascending id.
 *
 * @param db The connection.
 * @param limit The most blocks to read.
 * @returns The blocks.
 */
export async function findMessageFtsDatas(db: Prisma.TransactionClient, limit: number): Promise<MessageFtsData[]> {
  const rows = await db.messages_fts_data.findMany({ orderBy: { id: 'asc' }, take: limit });
  return rows.map(toMessageFtsData);
}

/**
 * Loads the index entry that points to a block.
 *
 * @param db The connection.
 * @param data The block.
 * @returns The block with its index entry.
 */
export async function loadMessageFtsDataIndexEntry(
  db: Prisma.TransactionClient,
  data: MessageFtsData,
): Promise<MessageFtsDataWithIndexEntry> {
  // The reverse of how `fts5_index.c` numbers leaf pages: (segid << 37) + page. Segments start at 1, so the
  // averages and structure blocks match nothing; the doclist index bit of its pages puts them past every page.
  const segid = data.id >> 37n;
  const page = data.id - (segid << 37n);
  return { ...data, indexEntry: { loaded: true, value: await findMessageFtsIdxByPage(db, segid, page) } };
}

/**
 * Counts the blocks.
 *
 * @param db The connection.
 * @returns The number of blocks.
 */
export async function countMessageFtsDatas(db: Prisma.TransactionClient): Promise<number> {
  return db.messages_fts_data.count();
}
