import type { Prisma } from '../../generated/prisma/client';
import { toVocabDelete } from '../vocabDelete/mapper';
import { toVocabFts } from '../vocabFts/mapper';
import { toVocabFtsDocsize } from '../vocabFtsDocsize/mapper';
import type { Vocab, VocabWithDeletes, VocabWithDocsize, VocabWithFts } from './domain';
import { VocabDataError } from './errors';
import { toVocab } from './mapper';
import { vocabRowSchema } from './schema';

/** Validates one raw row and maps it. */
function fromRow(row: unknown): Vocab {
  const parsed = vocabRowSchema.safeParse(row);
  if (!parsed.success) throw new VocabDataError(parsed.error);
  return toVocab(parsed.data);
}

/**
 * Reads one word.
 *
 * @param db The connection.
 * @param id The word's id.
 * @returns The word, or undefined.
 */
export async function findVocabById(db: Prisma.TransactionClient, id: number): Promise<Vocab | undefined> {
  const row = await db.vocab.findUnique({ where: { id } });
  return row ? toVocab(row) : undefined;
}

/**
 * Reads the words that are in the vocabulary among those given.
 *
 * @param db The connection.
 * @param words The words to look for.
 * @returns The stored ones, by ascending id.
 */
export async function findVocabByWords(db: Prisma.TransactionClient, words: readonly string[]): Promise<Vocab[]> {
  // One JSON parameter, so that any number of words stays within SQLite's limit on parameters.
  const rows: unknown[] = await db.$queryRaw`
    SELECT id, word FROM vocab WHERE word IN (SELECT value FROM json_each(${JSON.stringify(words)})) ORDER BY id`;
  return rows.map(fromRow);
}

/**
 * Reads the words starting with a prefix, shortest first.
 *
 * @param db The connection.
 * @param prefix The start of the words.
 * @param limit The most words to read.
 * @returns The words.
 */
export async function findVocabByPrefix(db: Prisma.TransactionClient, prefix: string, limit: number): Promise<Vocab[]> {
  // A range uses the index on `word`; Prisma cannot order by `length`.
  const rows: unknown[] = await db.$queryRaw`
    SELECT id, word FROM vocab WHERE word >= ${prefix} AND word < ${`${prefix}\u{10ffff}`}
    ORDER BY length(word) LIMIT ${limit}`;
  return rows.map(fromRow);
}

/**
 * Adds the words that are not in the vocabulary yet.
 *
 * @param db The connection.
 * @param words The words.
 * @returns The words that were added, with their new ids.
 */
export async function insertNewVocabWords(db: Prisma.TransactionClient, words: readonly string[]): Promise<Vocab[]> {
  // Prisma cannot skip duplicates on SQLite. `WHERE true` lets SQLite parse an insert from a select.
  const rows: unknown[] = await db.$queryRaw`
    INSERT OR IGNORE INTO vocab (word) SELECT value FROM json_each(${JSON.stringify(words)}) WHERE true
    RETURNING id, word`;
  return rows.map(fromRow);
}

/**
 * Counts the vocabulary.
 *
 * @param db The connection.
 * @returns The number of words.
 */
export async function countVocab(db: Prisma.TransactionClient): Promise<number> {
  return db.vocab.count();
}

/**
 * Loads the deletion variants of a word.
 *
 * @param db The connection.
 * @param vocab The word.
 * @returns The word with its variants.
 */
export async function loadVocabDeletes(db: Prisma.TransactionClient, vocab: Vocab): Promise<VocabWithDeletes> {
  const rows = await db.vocab_deletes.findMany({ where: { word_id: vocab.id }, orderBy: { variant: 'asc' } });
  return { ...vocab, deletes: { loaded: true, value: rows.map(toVocabDelete) } };
}

/**
 * Loads the trigram index entry of a word. It is found for every stored word, indexed or not.
 *
 * @param db The connection.
 * @param vocab The word.
 * @returns The word with its entry.
 */
export async function loadVocabFts(db: Prisma.TransactionClient, vocab: Vocab): Promise<VocabWithFts> {
  const row = await db.vocab_fts.findUnique({ where: { rowid: BigInt(vocab.id) } });
  return { ...vocab, fts: { loaded: true, value: row ? toVocabFts(row) : undefined } };
}

/**
 * Loads the size record of a word, which only an indexed word has.
 *
 * @param db The connection.
 * @param vocab The word.
 * @returns The word with its record.
 */
export async function loadVocabDocsize(db: Prisma.TransactionClient, vocab: Vocab): Promise<VocabWithDocsize> {
  const row = await db.vocab_fts_docsize.findUnique({ where: { id: BigInt(vocab.id) } });
  return { ...vocab, docsize: { loaded: true, value: row ? toVocabFtsDocsize(row) : undefined } };
}
