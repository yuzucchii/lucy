import type { AgentChannel } from './domain';
import type { AgentChannelPrismaModel } from './prisma';

/**
 * Maps an agent's channel back to the row it is stored as.
 *
 * @param channel The channel.
 * @returns The row.
 */
export function toAgentChannelPrisma(channel: AgentChannel): AgentChannelPrismaModel {
  return {
    channel_id: channel.channelId,
    guild_id: channel.guildId,
    agent_name: channel.agentName,
    last_message_id: channel.lastMessageId,
  };
}
