import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { VocabFtsDocsize, VocabFtsDocsizeWithVocab } from './domain';
import type { FindVocabFtsDocsizeInput, ListVocabFtsDocsizesInput } from './dto';
import { VocabFtsDocsizeNotFoundError, VocabFtsDocsizeValidationError } from './errors';
import {
  countVocabFtsDocsizes,
  findVocabFtsDocsizeById,
  findVocabFtsDocsizes,
  loadVocabFtsDocsizeVocab,
} from './repository';
import { findVocabFtsDocsizeInputSchema, listVocabFtsDocsizesInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link VocabFtsDocsizeValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new VocabFtsDocsizeValidationError(parsed.error);
  return parsed.data;
}

/**
 * Reads one entry, if there is one.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The entry, or undefined.
 */
export async function getVocabFtsDocsize(
  db: Prisma.TransactionClient,
  input: FindVocabFtsDocsizeInput,
): Promise<VocabFtsDocsize | undefined> {
  const { id } = validate(findVocabFtsDocsizeInputSchema, input);
  return findVocabFtsDocsizeById(db, id);
}

/**
 * Reads one entry that must exist.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The entry.
 */
export async function requireVocabFtsDocsize(
  db: Prisma.TransactionClient,
  input: FindVocabFtsDocsizeInput,
): Promise<VocabFtsDocsize> {
  const { id } = validate(findVocabFtsDocsizeInputSchema, input);
  const docsize = await findVocabFtsDocsizeById(db, id);
  if (!docsize) throw new VocabFtsDocsizeNotFoundError(id);
  return docsize;
}

/**
 * Lists the first entries, by ascending id.
 *
 * @param db The connection.
 * @param input The most entries to return.
 * @returns The entries.
 */
export async function listVocabFtsDocsizes(
  db: Prisma.TransactionClient,
  input: ListVocabFtsDocsizesInput,
): Promise<VocabFtsDocsize[]> {
  const { limit } = validate(listVocabFtsDocsizesInputSchema, input);
  return findVocabFtsDocsizes(db, limit);
}

/**
 * Reads one entry with its word.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The entry with its word, or undefined when there is no such entry.
 */
export async function getVocabFtsDocsizeWithVocab(
  db: Prisma.TransactionClient,
  input: FindVocabFtsDocsizeInput,
): Promise<VocabFtsDocsizeWithVocab | undefined> {
  const { id } = validate(findVocabFtsDocsizeInputSchema, input);
  const docsize = await findVocabFtsDocsizeById(db, id);
  return docsize ? loadVocabFtsDocsizeVocab(db, docsize) : undefined;
}

/**
 * Says how many words are indexed.
 *
 * @param db The connection.
 * @returns The number of entries.
 */
export async function getVocabFtsDocsizeCount(db: Prisma.TransactionClient): Promise<number> {
  return countVocabFtsDocsizes(db);
}
