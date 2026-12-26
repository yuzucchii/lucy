import type { ProfileCursor } from './domain';
import type { ProfileCursorPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type.
 *
 * @param row The row.
 * @returns The value.
 */
export function toProfileCursor(row: ProfileCursorPrismaModel): ProfileCursor {
  return { channelId: row.channel_id, messageId: row.message_id.toString() };
}
