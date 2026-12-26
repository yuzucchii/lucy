import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { VocabDelete, VocabDeleteWithWord } from './domain';
import type {
  AddVocabDeletesInput,
  FindVocabDeleteInput,
  FindVocabDeletesByVariantsInput,
  VocabDeleteEntry,
} from './dto';
import { VocabDeleteNotFoundError, VocabDeleteValidationError } from './errors';
import {
  countVocabDeletes,
  findVocabDelete,
  findVocabDeletesWithWordByVariants,
  insertVocabDeletes,
  loadVocabDeleteWord,
} from './repository';
import {
  addVocabDeletesInputSchema,
  findVocabDeleteInputSchema,
  findVocabDeletesByVariantsInputSchema,
} from './schema';

/** Returns the input as Zod accepts it, or throws {@link VocabDeleteValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new VocabDeleteValidationError(parsed.error);
  return parsed.data;
}

/**
 * Stores deletion variants of words.
 *
 * @param db The connection.
 * @param input The variants; duplicates and stored ones are skipped.
 * @returns How many were new.
 */
export async function addVocabDeletes(db: Prisma.TransactionClient, input: AddVocabDeletesInput): Promise<number> {
  const { entries } = validate(addVocabDeletesInputSchema, input);
  return insertVocabDeletes(
    db,
    entries.map((entry: VocabDeleteEntry) => ({
      variant: entry.variant,
      wordId: entry.wordId,
      word: { loaded: false },
    })),
  );
}

/**
 * Finds the words that have any of some variants.
 *
 * @param db The connection.
 * @param input The variants and the most entries to return.
 * @returns The entries with their words.
 */
export async function getVocabDeletesByVariants(
  db: Prisma.TransactionClient,
  input: FindVocabDeletesByVariantsInput,
): Promise<VocabDeleteWithWord[]> {
  const { variants, limit } = validate(findVocabDeletesByVariantsInputSchema, input);
  return findVocabDeletesWithWordByVariants(db, variants, limit);
}

/**
 * Reads one variant that must exist.
 *
 * @param db The connection.
 * @param input The variant and its word.
 * @returns The variant.
 */
export async function requireVocabDelete(
  db: Prisma.TransactionClient,
  input: FindVocabDeleteInput,
): Promise<VocabDelete> {
  const { variant, wordId } = validate(findVocabDeleteInputSchema, input);
  const vocabDelete = await findVocabDelete(db, variant, wordId);
  if (!vocabDelete) throw new VocabDeleteNotFoundError(variant, wordId);
  return vocabDelete;
}

/**
 * Reads one variant with its word.
 *
 * @param db The connection.
 * @param input The variant and its word.
 * @returns The variant with its word, or undefined when it is not stored.
 */
export async function getVocabDeleteWithWord(
  db: Prisma.TransactionClient,
  input: FindVocabDeleteInput,
): Promise<VocabDeleteWithWord | undefined> {
  const { variant, wordId } = validate(findVocabDeleteInputSchema, input);
  const vocabDelete = await findVocabDelete(db, variant, wordId);
  return vocabDelete ? loadVocabDeleteWord(db, vocabDelete) : undefined;
}

/**
 * Says how many variants are stored.
 *
 * @param db The connection.
 * @returns The number of entries.
 */
export async function getVocabDeleteCount(db: Prisma.TransactionClient): Promise<number> {
  return countVocabDeletes(db);
}
