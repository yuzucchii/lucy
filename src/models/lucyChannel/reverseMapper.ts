import type { LucyChannel } from './domain';
import type { LucyChannelPrismaModel } from './prisma';

/**
 * Maps a server's channel back to the row it is stored as.
 *
 * @param channel The channel.
 * @returns The row.
 */
export function toLucyChannelPrisma(channel: LucyChannel): LucyChannelPrismaModel {
  return { guild_id: channel.guildId, channel_id: channel.channelId };
}
