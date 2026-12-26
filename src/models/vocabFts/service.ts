import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { VocabFts, VocabFtsWithVocab } from './domain';
import type { FindVocabFtsInput, IndexVocabWordsInput, SearchVocabFtsInput, VocabFtsWord } from './dto';
import { VocabFtsNotFoundError, VocabFtsValidationError } from './errors';
import { countVocabFts, findVocabFtsByRowid, insertVocabFts, loadVocabFtsVocab, matchVocabFts } from './repository';
import { findVocabFtsInputSchema, indexVocabWordsInputSchema, searchVocabFtsInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link VocabFtsValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new VocabFtsValidationError(parsed.error);
  return parsed.data;
}

/**
 * Indexes words that were just added to the vocabulary.
 *
 * @param db The connection.
 * @param input The new words with their ids; none of them may be indexed already.
 * @returns How many were indexed.
 */
export async function indexVocabWords(db: Prisma.TransactionClient, input: IndexVocabWordsInput): Promise<number> {
  const { words } = validate(indexVocabWordsInputSchema, input);
  return insertVocabFts(
    db,
    words.map(({ id, word }: VocabFtsWord) =>({ rowid: id, word, vocab: { loaded: false } })),
  );
}

/**
 * Finds the words that share trigrams with a query, best first.
 *
 * @param db The connection.
 * @param input The FTS5 query and the most words to return.
 * @returns The matching words.
 */
export async function searchVocabFts(db: Prisma.TransactionClient, input: SearchVocabFtsInput): Promise<VocabFts[]> {
  const { match, limit } = validate(searchVocabFtsInputSchema, input);
  return matchVocabFts(db, match, limit);
}

/**
 * Reads one entry that must exist.
 *
 * @param db The connection.
 * @param input The rowid.
 * @returns The entry.
 */
export async function requireVocabFts(db: Prisma.TransactionClient, input: FindVocabFtsInput): Promise<VocabFts> {
  const { rowid } = validate(findVocabFtsInputSchema, input);
  const vocabFts = await findVocabFtsByRowid(db, rowid);
  if (!vocabFts) throw new VocabFtsNotFoundError(rowid);
  return vocabFts;
}

/**
 * Reads one entry with its vocabulary word.
 *
 * @param db The connection.
 * @param input The rowid.
 * @returns The entry with its word, or undefined when there is no such entry.
 */
export async function getVocabFtsWithVocab(
  db: Prisma.TransactionClient,
  input: FindVocabFtsInput,
): Promise<VocabFtsWithVocab | undefined> {
  const { rowid } = validate(findVocabFtsInputSchema, input);
  const vocabFts = await findVocabFtsByRowid(db, rowid);
  return vocabFts ? loadVocabFtsVocab(db, vocabFts) : undefined;
}

/**
 * Says how many entries the word index has.
 *
 * @param db The connection.
 * @returns The number of entries.
 */
export async function getVocabFtsCount(db: Prisma.TransactionClient): Promise<number> {
  return countVocabFts(db);
}
