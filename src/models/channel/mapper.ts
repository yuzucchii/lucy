import type { Channel } from './domain';
import type { ChannelPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type, with no relation loaded.
 *
 * @param row The row.
 * @returns The channel.
 */
export function toChannel(row: ChannelPrismaModel): Channel {
  return {
    id: row.id,
    guildId: row.guild_id,
    threadParentId: row.thread_parent_id,
    privateThread: row.private_thread === 1,
    threadParent: { loaded: false },
    threads: { loaded: false },
    sync: { loaded: false },
    messages: { loaded: false },
  };
}
