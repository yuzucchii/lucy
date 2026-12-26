// `vocab_fts_data` belongs to FTS5: a write would corrupt search, so there are reads only.
import type { Prisma } from '../../generated/prisma/client';
import { findVocabFtsIdxByPage } from '../vocabFtsIdx/repository';
import type { VocabFtsData, VocabFtsDataWithIndexEntry } from './domain';
import { toVocabFtsData } from './mapper';

// A rowid of `%_data` is, from the high bits down: the segment, the doclist-index flag, the height in that index
// and the page number (`fts5_dri` in SQLite's `fts5_index.c`). A segment leaf has flag and height zero.
const SEGMENT_SHIFT = 37n;
const PAGES_PER_SEGMENT = 1n << 31n;

/**
 * Reads one block.
 *
 * @param db The connection.
 * @param id The id of the block.
 * @returns The block, or undefined.
 */
export async function findVocabFtsDataById(
  db: Prisma.TransactionClient,
  id: bigint,
): Promise<VocabFtsData | undefined> {
  const row = await db.vocab_fts_data.findUnique({ where: { id } });
  return row ? toVocabFtsData(row) : undefined;
}

/**
 * Reads the blocks by ascending id.
 *
 * @param db The connection.
 * @param limit The most blocks to read.
 * @returns The blocks.
 */
export async function findVocabFtsDatas(db: Prisma.TransactionClient, limit: number): Promise<VocabFtsData[]> {
  const rows = await db.vocab_fts_data.findMany({ orderBy: { id: 'asc' }, take: limit });
  return rows.map(toVocabFtsData);
}

/**
 * Counts the blocks.
 *
 * @param db The connection.
 * @returns The number of blocks.
 */
export async function countVocabFtsDatas(db: Prisma.TransactionClient): Promise<number> {
  return db.vocab_fts_data.count();
}

/**
 * Loads the term index entry that points at a block.
 *
 * @param db The connection.
 * @param data The block.
 * @returns The block with its entry, which is undefined unless the block is a leaf page on which a term starts.
 */
export async function loadVocabFtsDataIndexEntry(
  db: Prisma.TransactionClient,
  data: VocabFtsData,
): Promise<VocabFtsDataWithIndexEntry> {
  const segid = data.id >> SEGMENT_SHIFT;
  // What is left below the segment is a page number only when the flag and the height are zero.
  const page = data.id - (segid << SEGMENT_SHIFT);
  const isLeaf = segid > 0n && page < PAGES_PER_SEGMENT;
  const entry = isLeaf ? await findVocabFtsIdxByPage(db, Number(segid), Number(page)) : undefined;
  return { ...data, indexEntry: { loaded: true, value: entry } };
}
