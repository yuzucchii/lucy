import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import { tokenize } from '../../search/text';
import type {
  Message,
  MessageAttachment,
  MessageWithChannel,
  MessageWithDeletion,
  MessageWithDocsize,
  MessageWithFts,
} from './domain';
import type {
  FindMessageInput,
  FindMessagesInput,
  FindRecentMessagesInput,
  RemoveChannelMessagesInput,
  RemoveMessagesInput,
  SaveMessageInput,
} from './dto';
import { MessageNotFoundError, MessageValidationError } from './errors';
import {
  countMessages,
  deleteMessagesByChannelIds,
  deleteMessagesByIds,
  findMessageById,
  findMessagesByIds,
  findRecentMessagesByChannel,
  loadMessageChannel,
  loadMessageDeletion,
  loadMessageDocsize,
  loadMessageFts,
  upsertMessages,
} from './repository';
import {
  findMessageInputSchema,
  findMessagesInputSchema,
  findRecentMessagesInputSchema,
  removeChannelMessagesInputSchema,
  removeMessagesInputSchema,
  saveMessageInputsSchema,
} from './schema';

/** Returns the input as Zod accepts it, or throws {@link MessageValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new MessageValidationError(parsed.error);
  return parsed.data;
}

/** The message a new input stands for, with the words it is found by. */
function toNewMessage(input: SaveMessageInput): Message {
  const { authorName, content, extraText, attachments } = input;
  const searchable = [
    authorName,
    content,
    extraText,
    ...attachments.map((attachment: MessageAttachment) => attachment.name),
  ];
  return {
    ...input,
    searchText: tokenize(searchable.join('\n')).join(' '),
    channel: { loaded: false },
    fts: { loaded: false },
    docsize: { loaded: false },
    deletion: { loaded: false },
  };
}

/** One version of each message: the one that writing them in turn would leave. */
function latestVersions(messages: readonly Message[]): Message[] {
  const latest = new Map<string, Message>();
  for (const message of messages) {
    const kept = latest.get(message.id);
    if (!kept || (message.editedAt ?? 0) >= (kept.editedAt ?? 0)) latest.set(message.id, message);
  }
  return [...latest.values()];
}

/**
 * Stores new messages and newer versions of known ones. It does not look at which messages were deleted: the
 * caller leaves those out.
 *
 * @param db The connection.
 * @param inputs The messages.
 * @returns The messages that were written; those older than the stored version are not among them.
 */
export async function saveMessages(
  db: Prisma.TransactionClient,
  inputs: readonly SaveMessageInput[],
): Promise<Message[]> {
  const messages = latestVersions(validate(saveMessageInputsSchema, inputs).map(toNewMessage));
  const written = new Set(await upsertMessages(db, messages));
  // SQLite gives ids back without leading zeros.
  return messages.filter((message: Message) => written.has(BigInt(message.id).toString()));
}

/**
 * Reads one message.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The message, or undefined.
 */
export async function getMessage(db: Prisma.TransactionClient, input: FindMessageInput): Promise<Message | undefined> {
  const { id } = validate(findMessageInputSchema, input);
  return findMessageById(db, id);
}

/**
 * Reads one message that must exist.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The message.
 */
export async function requireMessage(db: Prisma.TransactionClient, input: FindMessageInput): Promise<Message> {
  const { id } = validate(findMessageInputSchema, input);
  const message = await findMessageById(db, id);
  if (!message) throw new MessageNotFoundError(id);
  return message;
}

/**
 * Reads the stored messages among those asked for.
 *
 * @param db The connection.
 * @param input The ids.
 * @returns The stored ones, by ascending id.
 */
export async function getMessagesByIds(db: Prisma.TransactionClient, input: FindMessagesInput): Promise<Message[]> {
  const { ids } = validate(findMessagesInputSchema, input);
  return findMessagesByIds(db, ids);
}

/**
 * Reads the latest messages of a channel.
 *
 * @param db The connection.
 * @param input The channel and the most messages to return.
 * @returns The messages, oldest first.
 */
export async function getRecentMessages(
  db: Prisma.TransactionClient,
  input: FindRecentMessagesInput,
): Promise<Message[]> {
  const { channelId, limit } = validate(findRecentMessagesInputSchema, input);
  return findRecentMessagesByChannel(db, channelId, limit);
}

/**
 * Removes messages.
 *
 * @param db The connection.
 * @param input Their ids.
 * @returns How many were removed.
 */
export async function removeMessages(db: Prisma.TransactionClient, input: RemoveMessagesInput): Promise<number> {
  const { ids } = validate(removeMessagesInputSchema, input);
  return deleteMessagesByIds(db, ids);
}

/**
 * Removes every message of some channels.
 *
 * @param db The connection.
 * @param input The channels.
 * @returns How many messages were removed.
 */
export async function removeChannelMessages(
  db: Prisma.TransactionClient,
  input: RemoveChannelMessagesInput,
): Promise<number> {
  const { channelIds } = validate(removeChannelMessagesInputSchema, input);
  return deleteMessagesByChannelIds(db, channelIds);
}

/**
 * Reads one message with its channel.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The message with its channel, or undefined when the message is not stored.
 */
export async function getMessageWithChannel(
  db: Prisma.TransactionClient,
  input: FindMessageInput,
): Promise<MessageWithChannel | undefined> {
  const message = await getMessage(db, input);
  return message && loadMessageChannel(db, message);
}

/**
 * Reads one message with its full-text index entry.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The message with its entry, or undefined when the message is not stored.
 */
export async function getMessageWithFts(
  db: Prisma.TransactionClient,
  input: FindMessageInput,
): Promise<MessageWithFts | undefined> {
  const message = await getMessage(db, input);
  return message && loadMessageFts(db, message);
}

/**
 * Reads one message with what FTS5 recorded about its size.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The message with its size, or undefined when the message is not stored.
 */
export async function getMessageWithDocsize(
  db: Prisma.TransactionClient,
  input: FindMessageInput,
): Promise<MessageWithDocsize | undefined> {
  const message = await getMessage(db, input);
  return message && loadMessageDocsize(db, message);
}

/**
 * Reads one message with the record of its deletion, which a stored message normally does not have.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The message with its deletion record, or undefined when the message is not stored.
 */
export async function getMessageWithDeletion(
  db: Prisma.TransactionClient,
  input: FindMessageInput,
): Promise<MessageWithDeletion | undefined> {
  const message = await getMessage(db, input);
  return message && loadMessageDeletion(db, message);
}

/**
 * Says how many messages are stored.
 *
 * @param db The connection.
 * @returns The number of messages.
 */
export async function getMessageCount(db: Prisma.TransactionClient): Promise<number> {
  return countMessages(db);
}
