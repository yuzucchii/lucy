import type { Profile } from './domain';
import type { ProfilePrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type.
 *
 * @param row The row.
 * @returns The value.
 */
export function toProfile(row: ProfilePrismaModel): Profile {
  return { userId: row.user_id, updatedAt: Number(row.updated_at), detailCount: row.detail_count };
}
