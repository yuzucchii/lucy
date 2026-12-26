import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type {
  Channel,
  ChannelWithMessages,
  ChannelWithSync,
  ChannelWithThreadParent,
  ChannelWithThreads,
} from './domain';
import type {
  FindChannelInput,
  FindChannelsByGuildInput,
  FindChannelWithMessagesInput,
  RemoveChannelsInput,
  SaveChannelInput,
} from './dto';
import { ChannelNotFoundError, ChannelValidationError } from './errors';
import {
  countChannels,
  deleteChannelsByIds,
  findChannelById,
  findChannelsByGuild,
  findThreadIdsByParent,
  loadChannelMessages,
  loadChannelSync,
  loadChannelThreadParent,
  loadChannelThreads,
  upsertChannel,
} from './repository';
import {
  findChannelInputSchema,
  findChannelsByGuildInputSchema,
  findChannelWithMessagesInputSchema,
  removeChannelsInputSchema,
  saveChannelInputSchema,
} from './schema';

/** Returns the input as Zod accepts it, or throws {@link ChannelValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ChannelValidationError(parsed.error);
  return parsed.data;
}

/**
 * Records a channel, replacing what was recorded about it.
 *
 * @param db The connection.
 * @param input The channel.
 * @returns The recorded channel.
 */
export async function saveChannel(db: Prisma.TransactionClient, input: SaveChannelInput): Promise<Channel> {
  const channel: Channel = {
    ...validate(saveChannelInputSchema, input),
    threadParent: { loaded: false },
    threads: { loaded: false },
    sync: { loaded: false },
    messages: { loaded: false },
  };
  await upsertChannel(db, channel);
  return channel;
}

/**
 * Reads one channel.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The channel, or undefined.
 */
export async function getChannel(db: Prisma.TransactionClient, input: FindChannelInput): Promise<Channel | undefined> {
  const { id } = validate(findChannelInputSchema, input);
  return findChannelById(db, id);
}

/**
 * Reads one channel that must exist.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The channel.
 */
export async function requireChannel(db: Prisma.TransactionClient, input: FindChannelInput): Promise<Channel> {
  const { id } = validate(findChannelInputSchema, input);
  const channel = await findChannelById(db, id);
  if (!channel) throw new ChannelNotFoundError(id);
  return channel;
}

/**
 * Says whether a channel is recorded.
 *
 * @param db The connection.
 * @param input The id.
 * @returns Whether it is.
 */
export async function hasChannel(db: Prisma.TransactionClient, input: FindChannelInput): Promise<boolean> {
  return (await getChannel(db, input)) !== undefined;
}

/**
 * Lists the recorded channels of a server.
 *
 * @param db The connection.
 * @param input The server.
 * @returns The channels, by ascending id.
 */
export async function getChannelsByGuild(
  db: Prisma.TransactionClient,
  input: FindChannelsByGuildInput,
): Promise<Channel[]> {
  const { guildId } = validate(findChannelsByGuildInputSchema, input);
  return findChannelsByGuild(db, guildId);
}

/**
 * Lists the ids of the threads under a channel.
 *
 * @param db The connection.
 * @param input The channel's id.
 * @returns The thread ids, ascending.
 */
export async function getThreadIds(db: Prisma.TransactionClient, input: FindChannelInput): Promise<string[]> {
  const { id } = validate(findChannelInputSchema, input);
  return findThreadIdsByParent(db, id);
}

/**
 * Removes channels.
 *
 * @param db The connection.
 * @param input Their ids.
 * @returns How many were removed.
 */
export async function removeChannels(db: Prisma.TransactionClient, input: RemoveChannelsInput): Promise<number> {
  const { ids } = validate(removeChannelsInputSchema, input);
  return deleteChannelsByIds(db, ids);
}

/**
 * Says how many channels are recorded.
 *
 * @param db The connection.
 * @returns The number of channels.
 */
export async function getChannelCount(db: Prisma.TransactionClient): Promise<number> {
  return countChannels(db);
}

/**
 * Reads one channel with the channel it is a thread of.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The channel with its parent, or undefined when the channel is not recorded.
 */
export async function getChannelWithThreadParent(
  db: Prisma.TransactionClient,
  input: FindChannelInput,
): Promise<ChannelWithThreadParent | undefined> {
  const channel = await getChannel(db, input);
  return channel && loadChannelThreadParent(db, channel);
}

/**
 * Reads one channel with its threads.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The channel with its threads, or undefined when the channel is not recorded.
 */
export async function getChannelWithThreads(
  db: Prisma.TransactionClient,
  input: FindChannelInput,
): Promise<ChannelWithThreads | undefined> {
  const channel = await getChannel(db, input);
  return channel && loadChannelThreads(db, channel);
}

/**
 * Reads one channel with how far its history has been read.
 *
 * @param db The connection.
 * @param input The id.
 * @returns The channel with its history state, or undefined when the channel is not recorded.
 */
export async function getChannelWithSync(
  db: Prisma.TransactionClient,
  input: FindChannelInput,
): Promise<ChannelWithSync | undefined> {
  const channel = await getChannel(db, input);
  return channel && loadChannelSync(db, channel);
}

/**
 * Reads one channel with its latest messages.
 *
 * @param db The connection.
 * @param input The id and the most messages to read.
 * @returns The channel with its messages, oldest first, or undefined when the channel is not recorded.
 */
export async function getChannelWithMessages(
  db: Prisma.TransactionClient,
  input: FindChannelWithMessagesInput,
): Promise<ChannelWithMessages | undefined> {
  const { id, limit } = validate(findChannelWithMessagesInputSchema, input);
  const channel = await findChannelById(db, id);
  return channel && loadChannelMessages(db, channel, limit);
}
