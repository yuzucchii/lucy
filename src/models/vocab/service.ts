import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { Vocab, VocabWithDeletes, VocabWithDocsize, VocabWithFts } from './domain';
import type { FindVocabByPrefixInput, FindVocabByWordsInput, FindVocabInput, LearnVocabInput } from './dto';
import { VocabNotFoundError, VocabValidationError } from './errors';
import {
  countVocab,
  findVocabById,
  findVocabByPrefix,
  findVocabByWords,
  insertNewVocabWords,
  loadVocabDeletes,
  loadVocabDocsize,
  loadVocabFts,
} from './repository';
import {
  findVocabByPrefixInputSchema,
  findVocabByWordsInputSchema,
  findVocabInputSchema,
  learnVocabInputSchema,
} from './schema';

/** Returns the input as Zod accepts it, or throws {@link VocabValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new VocabValidationError(parsed.error);
  return parsed.data;
}

/**
 * Adds new words to the vocabulary.
 *
 * @param db The connection.
 * @param input The words; duplicates and known ones are skipped.
 * @returns The words that were new.
 */
export async function learnVocab(db: Prisma.TransactionClient, input: LearnVocabInput): Promise<Vocab[]> {
  const { words } = validate(learnVocabInputSchema, input);
  return insertNewVocabWords(db, words);
}

/**
 * Looks which of some words are known.
 *
 * @param db The connection.
 * @param input The words to look for.
 * @returns The known ones.
 */
export async function getVocabByWords(db: Prisma.TransactionClient, input: FindVocabByWordsInput): Promise<Vocab[]> {
  const { words } = validate(findVocabByWordsInputSchema, input);
  return findVocabByWords(db, words);
}

/**
 * Lists the words that start with a prefix, shortest first.
 *
 * @param db The connection.
 * @param input The prefix and the most words to return.
 * @returns The words.
 */
export async function getVocabByPrefix(db: Prisma.TransactionClient, input: FindVocabByPrefixInput): Promise<Vocab[]> {
  const { prefix, limit } = validate(findVocabByPrefixInputSchema, input);
  return findVocabByPrefix(db, prefix, limit);
}

/**
 * Reads one word that must exist.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The word.
 */
export async function requireVocab(db: Prisma.TransactionClient, input: FindVocabInput): Promise<Vocab> {
  const { id } = validate(findVocabInputSchema, input);
  const vocab = await findVocabById(db, id);
  if (!vocab) throw new VocabNotFoundError(id);
  return vocab;
}

/**
 * Reads one word that must exist, with its deletion variants.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The word with its variants.
 */
export async function requireVocabWithDeletes(
  db: Prisma.TransactionClient,
  input: FindVocabInput,
): Promise<VocabWithDeletes> {
  return loadVocabDeletes(db, await requireVocab(db, input));
}

/**
 * Reads one word with its trigram index entry.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The word with its entry, or undefined when there is no such word.
 */
export async function getVocabWithFts(
  db: Prisma.TransactionClient,
  input: FindVocabInput,
): Promise<VocabWithFts | undefined> {
  const { id } = validate(findVocabInputSchema, input);
  const vocab = await findVocabById(db, id);
  return vocab ? loadVocabFts(db, vocab) : undefined;
}

/**
 * Reads one word with its size record.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The word with its record, or undefined when there is no such word.
 */
export async function getVocabWithDocsize(
  db: Prisma.TransactionClient,
  input: FindVocabInput,
): Promise<VocabWithDocsize | undefined> {
  const { id } = validate(findVocabInputSchema, input);
  const vocab = await findVocabById(db, id);
  return vocab ? loadVocabDocsize(db, vocab) : undefined;
}

/**
 * Says how many words the vocabulary holds.
 *
 * @param db The connection.
 * @returns The number of words.
 */
export async function getVocabCount(db: Prisma.TransactionClient): Promise<number> {
  return countVocab(db);
}
