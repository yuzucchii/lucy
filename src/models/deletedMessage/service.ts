import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { DeletedMessage, DeletedMessageWithMessage } from './domain';
import type { FindDeletedMessageInput, FindDeletedMessagesInput, RememberDeletedMessagesInput } from './dto';
import { DeletedMessageNotFoundError, DeletedMessageValidationError } from './errors';
import {
  addDeletedMessages,
  countDeletedMessages,
  findDeletedMessageById,
  findDeletedMessageIds,
  loadDeletedMessageMessage,
} from './repository';
import {
  findDeletedMessageInputSchema,
  findDeletedMessagesInputSchema,
  rememberDeletedMessagesInputSchema,
} from './schema';

/** Returns the input as Zod accepts it, or throws {@link DeletedMessageValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new DeletedMessageValidationError(parsed.error);
  return parsed.data;
}

/**
 * Remembers that messages were deleted.
 *
 * @param db The connection.
 * @param input Their ids.
 * @returns How many were not remembered yet.
 */
export async function rememberDeletedMessages(
  db: Prisma.TransactionClient,
  input: RememberDeletedMessagesInput,
): Promise<number> {
  const { ids } = validate(rememberDeletedMessagesInputSchema, input);
  return addDeletedMessages(
    db,
    ids.map((id: string): DeletedMessage => ({ id, message: { loaded: false } })),
  );
}

/**
 * Says which of some messages were deleted.
 *
 * @param db The connection.
 * @param input The ids to look for.
 * @returns The deleted ones, ascending.
 */
export async function getDeletedMessageIds(
  db: Prisma.TransactionClient,
  input: FindDeletedMessagesInput,
): Promise<string[]> {
  const { ids } = validate(findDeletedMessagesInputSchema, input);
  return findDeletedMessageIds(db, ids);
}

/**
 * Says whether a message was deleted.
 *
 * @param db The connection.
 * @param input The id.
 * @returns Whether it was.
 */
export async function isMessageDeleted(
  db: Prisma.TransactionClient,
  input: FindDeletedMessageInput,
): Promise<boolean> {
  const { id } = validate(findDeletedMessageInputSchema, input);
  return (await findDeletedMessageById(db, id)) !== undefined;
}

/**
 * Reads one deletion that must be remembered.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The deleted message.
 */
export async function requireDeletedMessage(
  db: Prisma.TransactionClient,
  input: FindDeletedMessageInput,
): Promise<DeletedMessage> {
  const { id } = validate(findDeletedMessageInputSchema, input);
  const message = await findDeletedMessageById(db, id);
  if (!message) throw new DeletedMessageNotFoundError(id);
  return message;
}

/**
 * Reads one deletion record with the stored message it is about, which normally does not exist.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The record with its message, or undefined when the message is not recorded as deleted.
 */
export async function getDeletedMessageWithMessage(
  db: Prisma.TransactionClient,
  input: FindDeletedMessageInput,
): Promise<DeletedMessageWithMessage | undefined> {
  const { id } = validate(findDeletedMessageInputSchema, input);
  const message = await findDeletedMessageById(db, id);
  return message && loadDeletedMessageMessage(db, message);
}

/**
 * Says how many deletions are remembered.
 *
 * @param db The connection.
 * @returns The number of deleted messages.
 */
export async function getDeletedMessageCount(db: Prisma.TransactionClient): Promise<number> {
  return countDeletedMessages(db);
}
