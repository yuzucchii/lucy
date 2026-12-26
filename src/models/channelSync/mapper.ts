import type { ChannelSync } from './domain';
import type { ChannelSyncPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type, with no relation loaded.
 *
 * @param row The row.
 * @returns The history state.
 */
export function toChannelSync(row: ChannelSyncPrismaModel): ChannelSync {
  return {
    channelId: row.channel_id,
    newestId: row.newest_id,
    oldestId: row.oldest_id,
    reachedStart: row.reached_start === 1,
    channel: { loaded: false },
  };
}
