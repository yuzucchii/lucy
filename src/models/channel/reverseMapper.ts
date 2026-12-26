import type { Channel } from './domain';
import type { ChannelPrismaModel } from './prisma';

/**
 * Maps a channel back to the row it is stored as. Loaded relations are rows of other tables and are left out.
 *
 * @param channel The channel.
 * @returns The row.
 */
export function toChannelPrisma(channel: Channel): ChannelPrismaModel {
  return {
    id: channel.id,
    guild_id: channel.guildId,
    thread_parent_id: channel.threadParentId,
    private_thread: channel.privateThread ? 1 : 0,
  };
}
