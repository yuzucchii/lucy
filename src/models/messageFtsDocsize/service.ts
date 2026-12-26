import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { MessageFtsDocsize, MessageFtsDocsizeWithMessage } from './domain';
import type { FindMessageFtsDocsizeInput, ListMessageFtsDocsizesInput } from './dto';
import { MessageFtsDocsizeNotFoundError, MessageFtsDocsizeValidationError } from './errors';
import {
  countMessageFtsDocsizes,
  findMessageFtsDocsizeById,
  findMessageFtsDocsizes,
  loadMessageFtsDocsizeMessage,
} from './repository';
import { findMessageFtsDocsizeInputSchema, listMessageFtsDocsizesInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link MessageFtsDocsizeValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new MessageFtsDocsizeValidationError(parsed.error);
  return parsed.data;
}

/**
 * Reads one entry, if there is one.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The entry, or undefined.
 */
export async function getMessageFtsDocsize(
  db: Prisma.TransactionClient,
  input: FindMessageFtsDocsizeInput,
): Promise<MessageFtsDocsize | undefined> {
  const { id } = validate(findMessageFtsDocsizeInputSchema, input);
  return findMessageFtsDocsizeById(db, id);
}

/**
 * Reads one entry that must exist.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The entry.
 */
export async function requireMessageFtsDocsize(
  db: Prisma.TransactionClient,
  input: FindMessageFtsDocsizeInput,
): Promise<MessageFtsDocsize> {
  const { id } = validate(findMessageFtsDocsizeInputSchema, input);
  const docsize = await findMessageFtsDocsizeById(db, id);
  if (!docsize) throw new MessageFtsDocsizeNotFoundError(id);
  return docsize;
}

/**
 * Lists the first entries, by ascending id.
 *
 * @param db The connection.
 * @param input The most entries to return.
 * @returns The entries.
 */
export async function listMessageFtsDocsizes(
  db: Prisma.TransactionClient,
  input: ListMessageFtsDocsizesInput,
): Promise<MessageFtsDocsize[]> {
  const { limit } = validate(listMessageFtsDocsizesInputSchema, input);
  return findMessageFtsDocsizes(db, limit);
}

/**
 * Reads one entry with its message.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The entry with its message, or undefined when there is no such entry.
 */
export async function getMessageFtsDocsizeWithMessage(
  db: Prisma.TransactionClient,
  input: FindMessageFtsDocsizeInput,
): Promise<MessageFtsDocsizeWithMessage | undefined> {
  const { id } = validate(findMessageFtsDocsizeInputSchema, input);
  const docsize = await findMessageFtsDocsizeById(db, id);
  return docsize ? loadMessageFtsDocsizeMessage(db, docsize) : undefined;
}

/**
 * Says how many messages are indexed.
 *
 * @param db The connection.
 * @returns The number of entries.
 */
export async function getMessageFtsDocsizeCount(db: Prisma.TransactionClient): Promise<number> {
  return countMessageFtsDocsizes(db);
}
