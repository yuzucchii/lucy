import type { Prisma } from '../../generated/prisma/client';
import type { AgentChannel } from './domain';
import { toAgentChannel } from './mapper';
import { toAgentChannelPrisma } from './reverseMapper';

/**
 * Stores an agent's channel. It replaces what was stored for the channel, and for the agent in that server.
 *
 * @param db The connection.
 * @param channel The channel.
 * @returns Once it is written.
 */
export async function upsertAgentChannel(db: Prisma.TransactionClient, channel: AgentChannel): Promise<void> {
  const row = toAgentChannelPrisma(channel);
  // There are two unique keys, and a Prisma upsert only knows about one.
  await db.$executeRaw`
    INSERT OR REPLACE INTO agent_channels (channel_id, guild_id, agent_name, last_message_id)
    VALUES (${row.channel_id}, ${row.guild_id}, ${row.agent_name}, ${row.last_message_id})`;
}

/**
 * Reads the agent a channel is for.
 *
 * @param db The connection.
 * @param channelId The Discord channel.
 * @returns The channel, or undefined.
 */
export async function findAgentChannelById(
  db: Prisma.TransactionClient,
  channelId: string,
): Promise<AgentChannel | undefined> {
  const row = await db.agent_channels.findUnique({ where: { channel_id: channelId } });
  return row ? toAgentChannel(row) : undefined;
}

/**
 * Reads every agent's channel.
 *
 * @param db The connection.
 * @returns The channels, ordered by server and agent name.
 */
export async function findAgentChannels(db: Prisma.TransactionClient): Promise<AgentChannel[]> {
  const rows = await db.agent_channels.findMany({ orderBy: [{ guild_id: 'asc' }, { agent_name: 'asc' }] });
  return rows.map(toAgentChannel);
}

/**
 * Writes how far a channel's replies have been posted. A channel that is not stored stays that way.
 *
 * @param db The connection.
 * @param channelId The Discord channel.
 * @param lastMessageId The last reply posted.
 * @returns Once it is written.
 */
export async function updateAgentChannelCursor(
  db: Prisma.TransactionClient,
  channelId: string,
  lastMessageId: string,
): Promise<void> {
  await db.agent_channels.updateMany({ where: { channel_id: channelId }, data: { last_message_id: lastMessageId } });
}

/**
 * Forgets a channel.
 *
 * @param db The connection.
 * @param channelId The Discord channel.
 * @returns Whether it was stored.
 */
export async function deleteAgentChannelById(db: Prisma.TransactionClient, channelId: string): Promise<boolean> {
  const { count } = await db.agent_channels.deleteMany({ where: { channel_id: channelId } });
  return count > 0;
}

/**
 * Counts the channels.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function countAgentChannels(db: Prisma.TransactionClient): Promise<number> {
  return db.agent_channels.count();
}
