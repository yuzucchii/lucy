import type { ChannelSync } from './domain';
import type { ChannelSyncPrismaModel } from './prisma';

/**
 * Maps a history state back to the row it is stored as. Loaded relations are rows of other tables and are left out.
 *
 * @param sync The history state.
 * @returns The row.
 */
export function toChannelSyncPrisma(sync: ChannelSync): ChannelSyncPrismaModel {
  return {
    channel_id: sync.channelId,
    newest_id: sync.newestId,
    oldest_id: sync.oldestId,
    reached_start: sync.reachedStart ? 1 : 0,
  };
}
