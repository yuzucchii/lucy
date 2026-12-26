import type { AgentChannel } from './domain';
import type { AgentChannelPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type.
 *
 * @param row The row.
 * @returns The channel.
 */
export function toAgentChannel(row: AgentChannelPrismaModel): AgentChannel {
  return {
    channelId: row.channel_id,
    guildId: row.guild_id,
    agentName: row.agent_name,
    lastMessageId: row.last_message_id,
  };
}
