import type { ProfileCursor } from './domain';
import type { ProfileCursorPrismaModel } from './prisma';

/**
 * Maps a cursor back to the row it is stored as.
 *
 * @param cursor The value.
 * @returns The row.
 */
export function toProfileCursorPrisma(cursor: ProfileCursor): ProfileCursorPrismaModel {
  return { channel_id: cursor.channelId, message_id: BigInt(cursor.messageId) };
}
