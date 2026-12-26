// `vocab_fts_idx` belongs to FTS5: a write would corrupt search, so there are reads only.
// Prisma's SQLite adapter cannot read `term`, a blob in a column without a type, so rows are read with raw SQL
// that selects it as hexadecimal.
import type { Prisma } from '../../generated/prisma/client';
import { toVocabFtsData } from '../vocabFtsData/mapper';
import type { VocabFtsIdx, VocabFtsIdxWithPage } from './domain';
import { VocabFtsIdxDataError } from './errors';
import { toVocabFtsIdx } from './mapper';
import { vocabFtsIdxRowSchema } from './schema';

/** A leaf page's rowid in `%_data` has the segment from this bit up (`fts5_dri` in SQLite's `fts5_index.c`). */
const SEGMENT_SHIFT = 37n;

/** Validates one raw row and maps it. */
function fromRow(row: unknown): VocabFtsIdx {
  const parsed = vocabFtsIdxRowSchema.safeParse(row);
  if (!parsed.success) throw new VocabFtsIdxDataError(parsed.error);
  const { segid, term, pgno } = parsed.data;
  return toVocabFtsIdx({ segid, term: new Uint8Array(Buffer.from(term, 'hex')), pgno });
}

/**
 * Reads one entry.
 *
 * @param db The connection.
 * @param segid The segment.
 * @param term The term, byte for byte.
 * @returns The entry, or undefined.
 */
export async function findVocabFtsIdxByKey(
  db: Prisma.TransactionClient,
  segid: number,
  term: Uint8Array,
): Promise<VocabFtsIdx | undefined> {
  const rows: unknown[] = await db.$queryRaw`
    SELECT segid, hex(term) AS term, pgno FROM vocab_fts_idx
    WHERE segid = ${segid} AND term = ${new Uint8Array(term)}`;
  return rows.map(fromRow)[0];
}

/**
 * Reads the entry that points at one leaf page. No key covers the page number, so the segment is searched.
 *
 * @param db The connection.
 * @param segid The segment.
 * @param page The page number within the segment, without the flag `pgno` carries.
 * @returns The entry, or undefined when no term starts on that page.
 */
export async function findVocabFtsIdxByPage(
  db: Prisma.TransactionClient,
  segid: number,
  page: number,
): Promise<VocabFtsIdx | undefined> {
  const rows: unknown[] = await db.$queryRaw`
    SELECT segid, hex(term) AS term, pgno FROM vocab_fts_idx
    WHERE segid = ${segid} AND (pgno >> 1) = ${page}`;
  return rows.map(fromRow)[0];
}

/**
 * Reads the entries by ascending segment and term.
 *
 * @param db The connection.
 * @param limit The most entries to read.
 * @returns The entries.
 */
export async function findVocabFtsIdxs(db: Prisma.TransactionClient, limit: number): Promise<VocabFtsIdx[]> {
  // `vocab_fts_idx.term` is the blob; a bare `term` would sort by the hexadecimal alias.
  const rows: unknown[] = await db.$queryRaw`
    SELECT segid, hex(term) AS term, pgno FROM vocab_fts_idx
    ORDER BY segid, vocab_fts_idx.term LIMIT ${limit}`;
  return rows.map(fromRow);
}

/**
 * Counts the entries.
 *
 * @param db The connection.
 * @returns The number of entries.
 */
export async function countVocabFtsIdxs(db: Prisma.TransactionClient): Promise<number> {
  return db.vocab_fts_idx.count();
}

/**
 * Loads the leaf page an entry points at.
 *
 * @param db The connection.
 * @param idx The entry.
 * @returns The entry with its page, which is undefined when it has no page number or the page has been removed.
 */
export async function loadVocabFtsIdxPage(
  db: Prisma.TransactionClient,
  idx: VocabFtsIdx,
): Promise<VocabFtsIdxWithPage> {
  if (idx.pgno === null) return { ...idx, page: { loaded: true, value: undefined } };
  // The lowest bit of `pgno` only says whether the page has a doclist index.
  const id = (BigInt(idx.segid) << SEGMENT_SHIFT) + (BigInt(idx.pgno) >> 1n);
  const row = await db.vocab_fts_data.findUnique({ where: { id } });
  return { ...idx, page: { loaded: true, value: row ? toVocabFtsData(row) : undefined } };
}
