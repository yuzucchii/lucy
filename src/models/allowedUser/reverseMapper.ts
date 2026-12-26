import type { AllowedUser } from './domain';
import type { AllowedUserPrismaModel } from './prisma';

/**
 * Maps an allowed user back to the row it is stored as.
 *
 * @param user The value.
 * @returns The row.
 */
export function toAllowedUserPrisma(user: AllowedUser): AllowedUserPrismaModel {
  return { user_id: user.userId, level: user.level, added_at: BigInt(user.addedAt) };
}
