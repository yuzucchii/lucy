import type { LucyChannel } from './domain';
import type { LucyChannelPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type.
 *
 * @param row The row.
 * @returns The channel.
 */
export function toLucyChannel(row: LucyChannelPrismaModel): LucyChannel {
  return { guildId: row.guild_id, channelId: row.channel_id };
}
