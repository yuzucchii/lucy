import type { AllowedUser } from './domain';
import { AllowedUserDataError } from './errors';
import type { AllowedUserPrismaModel } from './prisma';
import { grantableLevelSchema } from './schema';

/**
 * Maps a stored row to the domain type.
 *
 * @param row The row.
 * @returns The allowed user.
 */
export function toAllowedUser(row: AllowedUserPrismaModel): AllowedUser {
  // Prisma types the column as any text.
  const level = grantableLevelSchema.safeParse(row.level);
  if (!level.success) throw new AllowedUserDataError(level.error);
  return { userId: row.user_id, level: level.data, addedAt: Number(row.added_at) };
}
