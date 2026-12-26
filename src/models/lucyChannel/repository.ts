import type { Prisma } from '../../generated/prisma/client';
import type { LucyChannel } from './domain';
import { toLucyChannel } from './mapper';
import { toLucyChannelPrisma } from './reverseMapper';

/**
 * Stores a server's channel, replacing the one stored for the server.
 *
 * @param db The connection.
 * @param channel The channel.
 * @returns Once it is written.
 */
export async function upsertLucyChannel(db: Prisma.TransactionClient, channel: LucyChannel): Promise<void> {
  const row = toLucyChannelPrisma(channel);
  await db.lucy_channels.upsert({ where: { guild_id: row.guild_id }, create: row, update: row });
}

/**
 * Reads a server's channel.
 *
 * @param db The connection.
 * @param guildId The server.
 * @returns The channel, or undefined.
 */
export async function findLucyChannelByGuildId(
  db: Prisma.TransactionClient,
  guildId: string,
): Promise<LucyChannel | undefined> {
  const row = await db.lucy_channels.findUnique({ where: { guild_id: guildId } });
  return row ? toLucyChannel(row) : undefined;
}

/**
 * Reads the server's channel a Discord channel is.
 *
 * @param db The connection.
 * @param channelId The Discord channel.
 * @returns The channel, or undefined.
 */
export async function findLucyChannelById(
  db: Prisma.TransactionClient,
  channelId: string,
): Promise<LucyChannel | undefined> {
  const row = await db.lucy_channels.findUnique({ where: { channel_id: channelId } });
  return row ? toLucyChannel(row) : undefined;
}

/**
 * Reads every server's channel.
 *
 * @param db The connection.
 * @returns The channels, ordered by server.
 */
export async function findLucyChannels(db: Prisma.TransactionClient): Promise<LucyChannel[]> {
  const rows = await db.lucy_channels.findMany({ orderBy: { guild_id: 'asc' } });
  return rows.map(toLucyChannel);
}

/**
 * Forgets a channel.
 *
 * @param db The connection.
 * @param channelId The Discord channel.
 * @returns Whether it was stored.
 */
export async function deleteLucyChannelById(db: Prisma.TransactionClient, channelId: string): Promise<boolean> {
  const { count } = await db.lucy_channels.deleteMany({ where: { channel_id: channelId } });
  return count > 0;
}

/**
 * Counts the channels.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function countLucyChannels(db: Prisma.TransactionClient): Promise<number> {
  return db.lucy_channels.count();
}
