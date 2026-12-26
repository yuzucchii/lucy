import type { Prisma } from '../../generated/prisma/client';
import { toVocab } from '../vocab/mapper';
import type { VocabFtsDocsize, VocabFtsDocsizeWithVocab } from './domain';
import { toVocabFtsDocsize } from './mapper';

/**
 * Reads one entry.
 *
 * @param db The connection.
 * @param id The id of the word.
 * @returns The entry, or undefined.
 */
export async function findVocabFtsDocsizeById(
  db: Prisma.TransactionClient,
  id: number,
): Promise<VocabFtsDocsize | undefined> {
  const row = await db.vocab_fts_docsize.findUnique({ where: { id: BigInt(id) } });
  return row ? toVocabFtsDocsize(row) : undefined;
}

/**
 * Reads the first entries.
 *
 * @param db The connection.
 * @param limit The most entries to read.
 * @returns The entries, by ascending id.
 */
export async function findVocabFtsDocsizes(
  db: Prisma.TransactionClient,
  limit: number,
): Promise<VocabFtsDocsize[]> {
  const rows = await db.vocab_fts_docsize.findMany({ orderBy: { id: 'asc' }, take: limit });
  return rows.map(toVocabFtsDocsize);
}

/**
 * Counts the entries, which is the number of indexed words.
 *
 * @param db The connection.
 * @returns The number of entries.
 */
export async function countVocabFtsDocsizes(db: Prisma.TransactionClient): Promise<number> {
  return db.vocab_fts_docsize.count();
}

/**
 * Loads the word an entry measures.
 *
 * @param db The connection.
 * @param docsize The entry.
 * @returns The entry with its word.
 */
export async function loadVocabFtsDocsizeVocab(
  db: Prisma.TransactionClient,
  docsize: VocabFtsDocsize,
): Promise<VocabFtsDocsizeWithVocab> {
  const row = await db.vocab.findUnique({ where: { id: docsize.id } });
  return { ...docsize, vocab: { loaded: true, value: row ? toVocab(row) : undefined } };
}
