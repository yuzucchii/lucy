import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { VocabFtsIdx, VocabFtsIdxWithPage } from './domain';
import type { FindVocabFtsIdxInput, ListVocabFtsIdxsInput } from './dto';
import { VocabFtsIdxNotFoundError, VocabFtsIdxValidationError } from './errors';
import { countVocabFtsIdxs, findVocabFtsIdxByKey, findVocabFtsIdxs, loadVocabFtsIdxPage } from './repository';
import { findVocabFtsIdxInputSchema, listVocabFtsIdxsInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link VocabFtsIdxValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new VocabFtsIdxValidationError(parsed.error);
  return parsed.data;
}

/**
 * Reads one entry, if there is one.
 *
 * @param db The connection.
 * @param input The segment and term.
 * @returns The entry, or undefined.
 */
export async function getVocabFtsIdx(
  db: Prisma.TransactionClient,
  input: FindVocabFtsIdxInput,
): Promise<VocabFtsIdx | undefined> {
  const { segid, term } = validate(findVocabFtsIdxInputSchema, input);
  return findVocabFtsIdxByKey(db, segid, term);
}

/**
 * Reads one entry that must exist.
 *
 * @param db The connection.
 * @param input The segment and term.
 * @returns The entry.
 */
export async function requireVocabFtsIdx(
  db: Prisma.TransactionClient,
  input: FindVocabFtsIdxInput,
): Promise<VocabFtsIdx> {
  const { segid, term } = validate(findVocabFtsIdxInputSchema, input);
  const idx = await findVocabFtsIdxByKey(db, segid, term);
  if (!idx) throw new VocabFtsIdxNotFoundError(segid, term);
  return idx;
}

/**
 * Lists the entries by ascending segment and term.
 *
 * @param db The connection.
 * @param input The most entries to return.
 * @returns The entries.
 */
export async function listVocabFtsIdxs(
  db: Prisma.TransactionClient,
  input: ListVocabFtsIdxsInput,
): Promise<VocabFtsIdx[]> {
  const { limit } = validate(listVocabFtsIdxsInputSchema, input);
  return findVocabFtsIdxs(db, limit);
}

/**
 * Reads one entry with the leaf page it points at.
 *
 * @param db The connection.
 * @param input The segment and term.
 * @returns The entry with its page, or undefined when there is no such entry.
 */
export async function getVocabFtsIdxWithPage(
  db: Prisma.TransactionClient,
  input: FindVocabFtsIdxInput,
): Promise<VocabFtsIdxWithPage | undefined> {
  const { segid, term } = validate(findVocabFtsIdxInputSchema, input);
  const idx = await findVocabFtsIdxByKey(db, segid, term);
  return idx ? loadVocabFtsIdxPage(db, idx) : undefined;
}

/**
 * Says how many entries there are.
 *
 * @param db The connection.
 * @returns The number of entries.
 */
export async function getVocabFtsIdxCount(db: Prisma.TransactionClient): Promise<number> {
  return countVocabFtsIdxs(db);
}
