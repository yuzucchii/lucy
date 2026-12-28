import type { PersonSetting } from './domain';
import type { PersonSettingPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type.
 *
 * @param row The row.
 * @returns The person's settings.
 */
export function toPersonSetting(row: PersonSettingPrismaModel): PersonSetting {
  return { userId: row.user_id, timeZone: row.time_zone };
}
