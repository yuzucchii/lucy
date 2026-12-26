import type { Prisma } from '../../generated/prisma/client';
import { toVocab } from '../vocab/mapper';
import type { VocabDelete, VocabDeleteWithWord } from './domain';
import { VocabDeleteDataError } from './errors';
import { toVocabDelete } from './mapper';
import { toVocabDeletePrisma } from './reverseMapper';
import { vocabDeleteWithWordRowSchema } from './schema';

/** Validates one raw row of the join and maps it, with its word loaded. */
function fromJoinedRow(row: unknown): VocabDeleteWithWord {
  const parsed = vocabDeleteWithWordRowSchema.safeParse(row);
  if (!parsed.success) throw new VocabDeleteDataError(parsed.error);
  const { variant, word_id, word } = parsed.data;
  return { ...toVocabDelete({ variant, word_id }), word: { loaded: true, value: toVocab({ id: word_id, word }) } };
}

/**
 * Reads one variant of one word.
 *
 * @param db The connection.
 * @param variant The variant.
 * @param wordId The id of the word.
 * @returns The variant, or undefined.
 */
export async function findVocabDelete(
  db: Prisma.TransactionClient,
  variant: string,
  wordId: number,
): Promise<VocabDelete | undefined> {
  const row = await db.vocab_deletes.findUnique({ where: { variant_word_id: { variant, word_id: wordId } } });
  return row ? toVocabDelete(row) : undefined;
}

/**
 * Stores the variants that are not stored yet.
 *
 * @param db The connection.
 * @param entries The variants.
 * @returns How many were added.
 */
export async function insertVocabDeletes(
  db: Prisma.TransactionClient,
  entries: readonly VocabDelete[],
): Promise<number> {
  // Prisma cannot skip duplicates on SQLite. `WHERE true` lets SQLite parse an insert from a select.
  const rows = JSON.stringify(entries.map(toVocabDeletePrisma));
  return db.$executeRaw`
    INSERT OR IGNORE INTO vocab_deletes (variant, word_id)
    SELECT json_extract(value, '$.variant'), json_extract(value, '$.word_id') FROM json_each(${rows}) WHERE true`;
}

/**
 * Reads the stored entries of any of some variants, each with its word.
 *
 * @param db The connection.
 * @param variants The variants to look for.
 * @param limit The most entries to read.
 * @returns The entries. A variant of a word that no longer exists is left out.
 */
export async function findVocabDeletesWithWordByVariants(
  db: Prisma.TransactionClient,
  variants: readonly string[],
  limit: number,
): Promise<VocabDeleteWithWord[]> {
  // One JSON parameter, so that any number of variants stays within SQLite's limit on parameters.
  const rows: unknown[] = await db.$queryRaw`
    SELECT d.variant, d.word_id, v.word FROM vocab_deletes d JOIN vocab v ON v.id = d.word_id
    WHERE d.variant IN (SELECT value FROM json_each(${JSON.stringify(variants)})) LIMIT ${limit}`;
  return rows.map(fromJoinedRow);
}

/**
 * Counts the stored variants.
 *
 * @param db The connection.
 * @returns The number of entries.
 */
export async function countVocabDeletes(db: Prisma.TransactionClient): Promise<number> {
  return db.vocab_deletes.count();
}

/**
 * Loads the word a variant was made from.
 *
 * @param db The connection.
 * @param vocabDelete The variant.
 * @returns The variant with its word.
 */
export async function loadVocabDeleteWord(
  db: Prisma.TransactionClient,
  vocabDelete: VocabDelete,
): Promise<VocabDeleteWithWord> {
  const row = await db.vocab.findUnique({ where: { id: vocabDelete.wordId } });
  return { ...vocabDelete, word: { loaded: true, value: row ? toVocab(row) : undefined } };
}
