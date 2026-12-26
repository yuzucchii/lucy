import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { MessageFtsData, MessageFtsDataWithIndexEntry } from './domain';
import type { FindMessageFtsDataInput, ListMessageFtsDatasInput } from './dto';
import { MessageFtsDataNotFoundError, MessageFtsDataValidationError } from './errors';
import {
  countMessageFtsDatas,
  findMessageFtsDataById,
  findMessageFtsDatas,
  loadMessageFtsDataIndexEntry,
} from './repository';
import { findMessageFtsDataInputSchema, listMessageFtsDatasInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link MessageFtsDataValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new MessageFtsDataValidationError(parsed.error);
  return parsed.data;
}

/**
 * Reads one block, if there is one.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The block, or undefined.
 */
export async function getMessageFtsData(
  db: Prisma.TransactionClient,
  input: FindMessageFtsDataInput,
): Promise<MessageFtsData | undefined> {
  const { id } = validate(findMessageFtsDataInputSchema, input);
  return findMessageFtsDataById(db, id);
}

/**
 * Reads one block that must exist.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The block.
 */
export async function requireMessageFtsData(
  db: Prisma.TransactionClient,
  input: FindMessageFtsDataInput,
): Promise<MessageFtsData> {
  const { id } = validate(findMessageFtsDataInputSchema, input);
  const data = await findMessageFtsDataById(db, id);
  if (!data) throw new MessageFtsDataNotFoundError(id);
  return data;
}

/**
 * Lists the blocks by ascending id.
 *
 * @param db The connection.
 * @param input The most blocks to return.
 * @returns The blocks.
 */
export async function listMessageFtsDatas(
  db: Prisma.TransactionClient,
  input: ListMessageFtsDatasInput,
): Promise<MessageFtsData[]> {
  const { limit } = validate(listMessageFtsDatasInputSchema, input);
  return findMessageFtsDatas(db, limit);
}

/**
 * Reads one block with the index entry that points to it.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The block with its index entry, or undefined when there is no such block.
 */
export async function getMessageFtsDataWithIndexEntry(
  db: Prisma.TransactionClient,
  input: FindMessageFtsDataInput,
): Promise<MessageFtsDataWithIndexEntry | undefined> {
  const data = await getMessageFtsData(db, input);
  return data && loadMessageFtsDataIndexEntry(db, data);
}

/**
 * Says how many blocks there are.
 *
 * @param db The connection.
 * @returns The number of blocks.
 */
export async function getMessageFtsDataCount(db: Prisma.TransactionClient): Promise<number> {
  return countMessageFtsDatas(db);
}
