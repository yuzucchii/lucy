import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { MessageFts, MessageFtsWithMessage } from './domain';
import type { CountMessageMatchesInput, FindMessageFtsInput, SearchMessageIdsInput } from './dto';
import { MessageFtsNotFoundError, MessageFtsValidationError } from './errors';
import {
  countMessageFts,
  countMessageFtsMatches,
  findMessageFtsByRowid,
  loadMessageFtsMessage,
  matchMessageIds,
} from './repository';
import { countMessageMatchesInputSchema, findMessageFtsInputSchema, searchMessageIdsInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link MessageFtsValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new MessageFtsValidationError(parsed.error);
  return parsed.data;
}

/**
 * Searches the messages of some channels of a server, newest first.
 *
 * @param db The connection.
 * @param input The FTS5 query, the server, the readable channels, what else has to fit and the most ids to return.
 * @returns The ids of the matching messages.
 */
export async function searchMessageIds(
  db: Prisma.TransactionClient,
  input: SearchMessageIdsInput,
): Promise<string[]> {
  const { match, guildId, channelIds, limit, ...filter } = validate(searchMessageIdsInputSchema, input);
  return matchMessageIds(db, match, guildId, channelIds, limit, filter);
}

/**
 * Says how many messages match a query, up to a cap.
 *
 * @param db The connection.
 * @param input The FTS5 query and where counting stops.
 * @returns The number of matches, at most the cap.
 */
export async function countMessageMatches(
  db: Prisma.TransactionClient,
  input: CountMessageMatchesInput,
): Promise<number> {
  const { match, cap } = validate(countMessageMatchesInputSchema, input);
  return countMessageFtsMatches(db, match, cap);
}

/**
 * Reads one entry that must exist.
 *
 * @param db The connection.
 * @param input The rowid.
 * @returns The entry.
 */
export async function requireMessageFts(
  db: Prisma.TransactionClient,
  input: FindMessageFtsInput,
): Promise<MessageFts> {
  const { rowid } = validate(findMessageFtsInputSchema, input);
  const messageFts = await findMessageFtsByRowid(db, rowid);
  if (!messageFts) throw new MessageFtsNotFoundError(rowid);
  return messageFts;
}

/**
 * Reads one entry with its message.
 *
 * @param db The connection.
 * @param input The rowid.
 * @returns The entry with its message, or undefined when there is no such entry.
 */
export async function getMessageFtsWithMessage(
  db: Prisma.TransactionClient,
  input: FindMessageFtsInput,
): Promise<MessageFtsWithMessage | undefined> {
  const { rowid } = validate(findMessageFtsInputSchema, input);
  const messageFts = await findMessageFtsByRowid(db, rowid);
  return messageFts ? loadMessageFtsMessage(db, messageFts) : undefined;
}

/**
 * Says how many entries the message index has.
 *
 * @param db The connection.
 * @returns The number of entries.
 */
export async function getMessageFtsCount(db: Prisma.TransactionClient): Promise<number> {
  return countMessageFts(db);
}
