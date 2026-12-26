import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { MessageFtsIdx, MessageFtsIdxWithPage } from './domain';
import type { FindMessageFtsIdxInput, ListMessageFtsIdxsInput } from './dto';
import { MessageFtsIdxNotFoundError, MessageFtsIdxValidationError } from './errors';
import { countMessageFtsIdxs, findMessageFtsIdxByKey, findMessageFtsIdxs, loadMessageFtsIdxPage } from './repository';
import { findMessageFtsIdxInputSchema, listMessageFtsIdxsInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link MessageFtsIdxValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new MessageFtsIdxValidationError(parsed.error);
  return parsed.data;
}

/**
 * Reads one entry, if there is one.
 *
 * @param db The connection.
 * @param input The segment and term.
 * @returns The entry, or undefined.
 */
export async function getMessageFtsIdx(
  db: Prisma.TransactionClient,
  input: FindMessageFtsIdxInput,
): Promise<MessageFtsIdx | undefined> {
  const { segid, term } = validate(findMessageFtsIdxInputSchema, input);
  return findMessageFtsIdxByKey(db, segid, term);
}

/**
 * Reads one entry that must exist.
 *
 * @param db The connection.
 * @param input The segment and term.
 * @returns The entry.
 */
export async function requireMessageFtsIdx(
  db: Prisma.TransactionClient,
  input: FindMessageFtsIdxInput,
): Promise<MessageFtsIdx> {
  const { segid, term } = validate(findMessageFtsIdxInputSchema, input);
  const idx = await findMessageFtsIdxByKey(db, segid, term);
  if (!idx) throw new MessageFtsIdxNotFoundError(segid, term);
  return idx;
}

/**
 * Lists the entries by ascending segment and term.
 *
 * @param db The connection.
 * @param input The most entries to return.
 * @returns The entries.
 */
export async function listMessageFtsIdxs(
  db: Prisma.TransactionClient,
  input: ListMessageFtsIdxsInput,
): Promise<MessageFtsIdx[]> {
  const { limit } = validate(listMessageFtsIdxsInputSchema, input);
  return findMessageFtsIdxs(db, limit);
}

/**
 * Reads one entry with the page it points to.
 *
 * @param db The connection.
 * @param input The segment and term.
 * @returns The entry with its page, or undefined when there is no such entry.
 */
export async function getMessageFtsIdxWithPage(
  db: Prisma.TransactionClient,
  input: FindMessageFtsIdxInput,
): Promise<MessageFtsIdxWithPage | undefined> {
  const idx = await getMessageFtsIdx(db, input);
  return idx && loadMessageFtsIdxPage(db, idx);
}

/**
 * Says how many entries there are.
 *
 * @param db The connection.
 * @returns The number of entries.
 */
export async function getMessageFtsIdxCount(db: Prisma.TransactionClient): Promise<number> {
  return countMessageFtsIdxs(db);
}
