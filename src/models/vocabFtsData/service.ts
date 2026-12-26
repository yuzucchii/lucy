import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { VocabFtsData, VocabFtsDataWithIndexEntry } from './domain';
import type { FindVocabFtsDataInput, ListVocabFtsDatasInput } from './dto';
import { VocabFtsDataNotFoundError, VocabFtsDataValidationError } from './errors';
import {
  countVocabFtsDatas,
  findVocabFtsDataById,
  findVocabFtsDatas,
  loadVocabFtsDataIndexEntry,
} from './repository';
import { findVocabFtsDataInputSchema, listVocabFtsDatasInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link VocabFtsDataValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new VocabFtsDataValidationError(parsed.error);
  return parsed.data;
}

/**
 * Reads one block, if there is one.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The block, or undefined.
 */
export async function getVocabFtsData(
  db: Prisma.TransactionClient,
  input: FindVocabFtsDataInput,
): Promise<VocabFtsData | undefined> {
  const { id } = validate(findVocabFtsDataInputSchema, input);
  return findVocabFtsDataById(db, id);
}

/**
 * Reads one block that must exist.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The block.
 */
export async function requireVocabFtsData(
  db: Prisma.TransactionClient,
  input: FindVocabFtsDataInput,
): Promise<VocabFtsData> {
  const { id } = validate(findVocabFtsDataInputSchema, input);
  const data = await findVocabFtsDataById(db, id);
  if (!data) throw new VocabFtsDataNotFoundError(id);
  return data;
}

/**
 * Lists the blocks by ascending id.
 *
 * @param db The connection.
 * @param input The most blocks to return.
 * @returns The blocks.
 */
export async function listVocabFtsDatas(
  db: Prisma.TransactionClient,
  input: ListVocabFtsDatasInput,
): Promise<VocabFtsData[]> {
  const { limit } = validate(listVocabFtsDatasInputSchema, input);
  return findVocabFtsDatas(db, limit);
}

/**
 * Reads one block with the term index entry that points at it.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The block with its entry, or undefined when there is no such block.
 */
export async function getVocabFtsDataWithIndexEntry(
  db: Prisma.TransactionClient,
  input: FindVocabFtsDataInput,
): Promise<VocabFtsDataWithIndexEntry | undefined> {
  const { id } = validate(findVocabFtsDataInputSchema, input);
  const data = await findVocabFtsDataById(db, id);
  return data ? loadVocabFtsDataIndexEntry(db, data) : undefined;
}

/**
 * Says how many blocks there are.
 *
 * @param db The connection.
 * @returns The number of blocks.
 */
export async function getVocabFtsDataCount(db: Prisma.TransactionClient): Promise<number> {
  return countVocabFtsDatas(db);
}
