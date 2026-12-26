import type { Profile } from './domain';
import type { ProfilePrismaModel } from './prisma';

/**
 * Maps a profile back to the row it is stored as.
 *
 * @param profile The value.
 * @returns The row.
 */
export function toProfilePrisma(profile: Profile): ProfilePrismaModel {
  return { user_id: profile.userId, updated_at: BigInt(profile.updatedAt), detail_count: profile.detailCount };
}
