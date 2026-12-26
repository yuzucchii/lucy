import type { ProfileOptOut } from './domain';
import type { ProfileOptOutPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type.
 *
 * @param row The row.
 * @returns The value.
 */
export function toProfileOptOut(row: ProfileOptOutPrismaModel): ProfileOptOut {
  return { userId: row.user_id, optedOutAt: Number(row.opted_out_at) };
}
