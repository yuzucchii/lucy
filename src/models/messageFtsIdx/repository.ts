// `messages_fts_idx` belongs to FTS5: a write would corrupt search, so there are reads only.
// Prisma's SQLite adapter cannot read `term`, a blob in a column without a type, so rows are read with raw SQL
// that selects it as hexadecimal.
import type { Prisma } from '../../generated/prisma/client';
import { toMessageFtsData } from '../messageFtsData/mapper';
import type { MessageFtsIdx, MessageFtsIdxWithPage } from './domain';
import { MessageFtsIdxDataError } from './errors';
import { toMessageFtsIdx } from './mapper';
import { messageFtsIdxRowSchema } from './schema';

/** Validates one raw row and maps it. */
function fromRow(row: unknown): MessageFtsIdx {
  const parsed = messageFtsIdxRowSchema.safeParse(row);
  if (!parsed.success) throw new MessageFtsIdxDataError(parsed.error);
  const { segid, term, pgno } = parsed.data;
  return toMessageFtsIdx({ segid, term: new Uint8Array(Buffer.from(term, 'hex')), pgno });
}

/**
 * Reads one entry.
 *
 * @param db The connection.
 * @param segid The segment.
 * @param term The term, byte for byte.
 * @returns The entry, or undefined.
 */
export async function findMessageFtsIdxByKey(
  db: Prisma.TransactionClient,
  segid: number,
  term: Uint8Array,
): Promise<MessageFtsIdx | undefined> {
  const rows: unknown[] = await db.$queryRaw`
    SELECT segid, hex(term) AS term, pgno FROM messages_fts_idx
    WHERE segid = ${segid} AND term = ${new Uint8Array(term)}`;
  return rows.map(fromRow)[0];
}

/**
 * Reads the entry of one leaf page.
 *
 * @param db The connection.
 * @param segid The segment.
 * @param page The number of the page in the segment.
 * @returns The entry, or undefined when no term starts on that page.
 */
export async function findMessageFtsIdxByPage(
  db: Prisma.TransactionClient,
  segid: bigint,
  page: bigint,
): Promise<MessageFtsIdx | undefined> {
  // `pgno` holds the page above the bit that says whether the term has a doclist index.
  const rows: unknown[] = await db.$queryRaw`
    SELECT segid, hex(term) AS term, pgno FROM messages_fts_idx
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
export async function findMessageFtsIdxs(db: Prisma.TransactionClient, limit: number): Promise<MessageFtsIdx[]> {
  // `messages_fts_idx.term` is the blob; a bare `term` would sort by the hexadecimal alias.
  const rows: unknown[] = await db.$queryRaw`
    SELECT segid, hex(term) AS term, pgno FROM messages_fts_idx
    ORDER BY segid, messages_fts_idx.term LIMIT ${limit}`;
  return rows.map(fromRow);
}

/**
 * Loads the page an entry points to.
 *
 * @param db The connection.
 * @param idx The entry.
 * @returns The entry with its page.
 */
export async function loadMessageFtsIdxPage(
  db: Prisma.TransactionClient,
  idx: MessageFtsIdx,
): Promise<MessageFtsIdxWithPage> {
  if (idx.pgno === null) return { ...idx, page: { loaded: true, value: undefined } };
  // As `fts5_index.c` numbers them: a leaf page is block (segid << 37) + page, and `pgno` holds the page above a
  // flag bit that says whether the term has a doclist index.
  const id = (BigInt(idx.segid) << 37n) + (BigInt(idx.pgno) >> 1n);
  const row = await db.messages_fts_data.findUnique({ where: { id } });
  return { ...idx, page: { loaded: true, value: row ? toMessageFtsData(row) : undefined } };
}

/**
 * Counts the entries.
 *
 * @param db The connection.
 * @returns The number of entries.
 */
export async function countMessageFtsIdxs(db: Prisma.TransactionClient): Promise<number> {
  return db.messages_fts_idx.count();
}
