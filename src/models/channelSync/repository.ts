import type { Prisma } from '../../generated/prisma/client';
import { toChannel } from '../channel/mapper';
import type { ChannelSync, ChannelSyncWithChannel } from './domain';
import type { ChannelSyncChanges } from './dto';
import { toChannelSync } from './mapper';
import { toChannelSyncPrisma } from './reverseMapper';

/**
 * Reads the history state of a channel.
 *
 * @param db The connection.
 * @param channelId The channel.
 * @returns The state, or undefined.
 */
export async function findChannelSyncByChannelId(
  db: Prisma.TransactionClient,
  channelId: string,
): Promise<ChannelSync | undefined> {
  const row = await db.channel_sync.findUnique({ where: { channel_id: channelId } });
  return row ? toChannelSync(row) : undefined;
}

/**
 * Writes the whole history state of a channel, replacing the stored one.
 *
 * @param db The connection.
 * @param sync The state.
 * @returns Once it is written.
 */
export async function upsertChannelSync(db: Prisma.TransactionClient, sync: ChannelSync): Promise<void> {
  const row = toChannelSyncPrisma(sync);
  await db.channel_sync.upsert({ where: { channel_id: row.channel_id }, create: row, update: row });
}

/**
 * Changes parts of a stored history state. Only the columns of the given fields are written, so that writers of
 * different fields do not undo each other.
 *
 * @param db The connection.
 * @param channelId The channel.
 * @param changes The new values.
 * @returns How many rows were written: none when nothing is stored for the channel or nothing was given.
 */
export async function updateChannelSyncFields(
  db: Prisma.TransactionClient,
  channelId: string,
  changes: ChannelSyncChanges,
): Promise<number> {
  const { newestId, oldestId, reachedStart } = changes;
  // Prisma leaves out the columns whose value is undefined.
  const { count } = await db.channel_sync.updateMany({
    where: { channel_id: channelId },
    data: {
      newest_id: newestId,
      oldest_id: oldestId,
      reached_start: reachedStart === undefined ? undefined : Number(reachedStart),
    },
  });
  return count;
}

/**
 * Moves the newest end of a history state forward, never back.
 *
 * @param db The connection.
 * @param channelId The channel.
 * @param messageId The message that may be the newest now.
 * @returns How many rows were written: none when the message is not newer or nothing is stored for the channel.
 */
export async function advanceChannelSyncNewestId(
  db: Prisma.TransactionClient,
  channelId: string,
  messageId: string,
): Promise<number> {
  // One statement, compared as numbers: as text, a shorter snowflake could pass for a newer one.
  return db.$executeRaw`
    UPDATE channel_sync SET newest_id = ${messageId}
    WHERE channel_id = ${channelId} AND CAST(newest_id AS INTEGER) < CAST(${messageId} AS INTEGER)`;
}

/**
 * Removes the history states of some channels.
 *
 * @param db The connection.
 * @param channelIds The channels.
 * @returns How many states were removed.
 */
export async function deleteChannelSyncsByChannelIds(
  db: Prisma.TransactionClient,
  channelIds: readonly string[],
): Promise<number> {
  // One JSON parameter, so that any number of ids stays within SQLite's limit on parameters.
  return db.$executeRaw`
    DELETE FROM channel_sync WHERE channel_id IN (SELECT value FROM json_each(${JSON.stringify(channelIds)}))`;
}

/**
 * Counts the history states.
 *
 * @param db The connection.
 * @returns The number of states.
 */
export async function countChannelSyncs(db: Prisma.TransactionClient): Promise<number> {
  return db.channel_sync.count();
}

/**
 * Loads the channel of a history state.
 *
 * @param db The connection.
 * @param sync The state.
 * @returns The state with its channel.
 */
export async function loadChannelSyncChannel(
  db: Prisma.TransactionClient,
  sync: ChannelSync,
): Promise<ChannelSyncWithChannel> {
  const row = await db.channels.findUnique({ where: { id: sync.channelId } });
  return { ...sync, channel: { loaded: true, value: row ? toChannel(row) : undefined } };
}
