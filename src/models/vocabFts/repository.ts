import type { Prisma } from '../../generated/prisma/client';
import { toVocab } from '../vocab/mapper';
import type { VocabFts, VocabFtsWithVocab } from './domain';
import { VocabFtsDataError } from './errors';
import { toVocabFts } from './mapper';
import { vocabFtsRowSchema } from './schema';

/** Validates one raw row and maps it. */
function fromRow(row: unknown): VocabFts {
  const parsed = vocabFtsRowSchema.safeParse(row);
  if (!parsed.success) throw new VocabFtsDataError(parsed.error);
  return toVocabFts({ rowid: BigInt(parsed.data.rowid), word: parsed.data.word });
}

/**
 * Adds words to the trigram index. The table only indexes `vocab`, so each word must have just been added
 * there and must not be indexed yet: indexing it twice corrupts the index.
 *
 * @param db The connection.
 * @param entries The words with their ids.
 * @returns How many were indexed.
 */
export async function insertVocabFts(db: Prisma.TransactionClient, entries: readonly VocabFts[]): Promise<number> {
  const rows = JSON.stringify(entries.map((entry: VocabFts) =>({ rowid: entry.rowid, word: entry.word })));
  return db.$executeRaw`
    INSERT INTO vocab_fts (rowid, word)
    SELECT json_extract(value, '$.rowid'), json_extract(value, '$.word') FROM json_each(${rows})`;
}

/**
 * Searches the trigram index, best matches first.
 *
 * @param db The connection.
 * @param match The query, in the syntax of FTS5.
 * @param limit The most entries to read.
 * @returns The matching words.
 */
export async function matchVocabFts(db: Prisma.TransactionClient, match: string, limit: number): Promise<VocabFts[]> {
  const rows: unknown[] = await db.$queryRaw`
    SELECT rowid, word FROM vocab_fts WHERE vocab_fts MATCH ${match} ORDER BY rank LIMIT ${limit}`;
  return rows.map(fromRow);
}

/**
 * Reads one entry. FTS5 reads it from `vocab`, so it is found whether or not it has been indexed.
 *
 * @param db The connection.
 * @param rowid The id of the word.
 * @returns The entry, or undefined.
 */
export async function findVocabFtsByRowid(db: Prisma.TransactionClient, rowid: number): Promise<VocabFts | undefined> {
  const row = await db.vocab_fts.findUnique({ where: { rowid: BigInt(rowid) } });
  return row ? toVocabFts(row) : undefined;
}

/**
 * Counts the entries. FTS5 counts the rows of `vocab`, indexed or not.
 *
 * @param db The connection.
 * @returns The number of entries.
 */
export async function countVocabFts(db: Prisma.TransactionClient): Promise<number> {
  return db.vocab_fts.count();
}

/**
 * Loads the vocabulary word behind an entry.
 *
 * @param db The connection.
 * @param vocabFts The entry.
 * @returns The entry with its word.
 */
export async function loadVocabFtsVocab(
  db: Prisma.TransactionClient,
  vocabFts: VocabFts,
): Promise<VocabFtsWithVocab> {
  const row = await db.vocab.findUnique({ where: { id: vocabFts.rowid } });
  return { ...vocabFts, vocab: { loaded: true, value: row ? toVocab(row) : undefined } };
}
