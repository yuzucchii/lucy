import type { Prisma } from '../../generated/prisma/client';
import type { ProfileCursor } from './domain';
import { toProfileCursor } from './mapper';
import { toProfileCursorPrisma } from './reverseMapper';

/**
 * Writes the position in a channel, replacing the stored one.
 *
 * @param db The connection.
 * @param cursor The position.
 * @returns Once it is written.
 */
export async function upsertProfileCursor(db: Prisma.TransactionClient, cursor: ProfileCursor): Promise<void> {
  const row = toProfileCursorPrisma(cursor);
  await db.profile_cursors.upsert({ where: { channel_id: row.channel_id }, create: row, update: row });
}

/**
 * Reads the position in a channel.
 *
 * @param db The connection.
 * @param channelId The channel.
 * @returns The position, or undefined.
 */
export async function findProfileCursorByChannelId(
  db: Prisma.TransactionClient,
  channelId: string,
): Promise<ProfileCursor | undefined> {
  const row = await db.profile_cursors.findUnique({ where: { channel_id: channelId } });
  return row ? toProfileCursor(row) : undefined;
}

/**
 * Forgets every position.
 *
 * @param db The connection.
 * @returns Once they are gone.
 */
export async function deleteProfileCursors(db: Prisma.TransactionClient): Promise<void> {
  await db.profile_cursors.deleteMany();
}

/**
 * Counts the cursors.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function countProfileCursors(db: Prisma.TransactionClient): Promise<number> {
  return db.profile_cursors.count();
}
