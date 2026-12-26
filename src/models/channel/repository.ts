import type { Prisma } from '../../generated/prisma/client';
import { toChannelSync } from '../channelSync/mapper';
import { toMessage } from '../message/mapper';
import type {
  Channel,
  ChannelWithMessages,
  ChannelWithSync,
  ChannelWithThreadParent,
  ChannelWithThreads,
} from './domain';
import { toChannel } from './mapper';
import { toChannelPrisma } from './reverseMapper';

/**
 * Reads one channel.
 *
 * @param db The connection.
 * @param id The channel's snowflake.
 * @returns The channel, or undefined.
 */
export async function findChannelById(db: Prisma.TransactionClient, id: string): Promise<Channel | undefined> {
  const row = await db.channels.findUnique({ where: { id } });
  return row ? toChannel(row) : undefined;
}

/**
 * Reads the recorded channels of a server.
 *
 * @param db The connection.
 * @param guildId The server.
 * @returns The channels, by ascending id.
 */
export async function findChannelsByGuild(db: Prisma.TransactionClient, guildId: string): Promise<Channel[]> {
  const rows = await db.channels.findMany({ where: { guild_id: guildId }, orderBy: { id: 'asc' } });
  return rows.map(toChannel);
}

/**
 * Reads the ids of the threads under a channel.
 *
 * @param db The connection.
 * @param parentId The channel.
 * @returns The thread ids, ascending.
 */
export async function findThreadIdsByParent(db: Prisma.TransactionClient, parentId: string): Promise<string[]> {
  const rows = await db.channels.findMany({
    where: { thread_parent_id: parentId },
    select: { id: true },
    orderBy: { id: 'asc' },
  });
  return rows.map((row: Pick<Channel, 'id'>) => row.id);
}

/**
 * Records a channel, replacing what was recorded about it.
 *
 * @param db The connection.
 * @param channel The channel.
 * @returns Once it is written.
 */
export async function upsertChannel(db: Prisma.TransactionClient, channel: Channel): Promise<void> {
  const row = toChannelPrisma(channel);
  await db.channels.upsert({ where: { id: row.id }, create: row, update: row });
}

/**
 * Removes channels.
 *
 * @param db The connection.
 * @param ids Their snowflakes.
 * @returns How many were removed.
 */
export async function deleteChannelsByIds(db: Prisma.TransactionClient, ids: readonly string[]): Promise<number> {
  // One JSON parameter, so that any number of ids stays within SQLite's limit on parameters.
  return db.$executeRaw`DELETE FROM channels WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`;
}

/**
 * Counts the recorded channels.
 *
 * @param db The connection.
 * @returns The number of channels.
 */
export async function countChannels(db: Prisma.TransactionClient): Promise<number> {
  return db.channels.count();
}

/**
 * Loads the channel a thread belongs to.
 *
 * @param db The connection.
 * @param channel The thread.
 * @returns The channel with its parent.
 */
export async function loadChannelThreadParent(
  db: Prisma.TransactionClient,
  channel: Channel,
): Promise<ChannelWithThreadParent> {
  const value = channel.threadParentId === null ? undefined : await findChannelById(db, channel.threadParentId);
  return { ...channel, threadParent: { loaded: true, value } };
}

/**
 * Loads the threads of a channel.
 *
 * @param db The connection.
 * @param channel The channel.
 * @returns The channel with its threads, by ascending id.
 */
export async function loadChannelThreads(
  db: Prisma.TransactionClient,
  channel: Channel,
): Promise<ChannelWithThreads> {
  const rows = await db.channels.findMany({ where: { thread_parent_id: channel.id }, orderBy: { id: 'asc' } });
  return { ...channel, threads: { loaded: true, value: rows.map(toChannel) } };
}

/**
 * Loads how far a channel's history has been read.
 *
 * @param db The connection.
 * @param channel The channel.
 * @returns The channel with its history state.
 */
export async function loadChannelSync(db: Prisma.TransactionClient, channel: Channel): Promise<ChannelWithSync> {
  const row = await db.channel_sync.findUnique({ where: { channel_id: channel.id } });
  return { ...channel, sync: { loaded: true, value: row ? toChannelSync(row) : undefined } };
}

/**
 * Loads the latest messages of a channel.
 *
 * @param db The connection.
 * @param channel The channel.
 * @param limit The most messages to read.
 * @returns The channel with its messages, oldest first.
 */
export async function loadChannelMessages(
  db: Prisma.TransactionClient,
  channel: Channel,
  limit: number,
): Promise<ChannelWithMessages> {
  const rows = await db.messages.findMany({ where: { channel_id: channel.id }, orderBy: { id: 'desc' }, take: limit });
  return { ...channel, messages: { loaded: true, value: rows.reverse().map(toMessage) } };
}
