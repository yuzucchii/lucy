import type { PersonSetting } from './domain';
import type { PersonSettingPrismaModel } from './prisma';

/**
 * Maps a person's settings back to the row they are stored as.
 *
 * @param setting The settings.
 * @returns The row.
 */
export function toPersonSettingPrisma(setting: PersonSetting): PersonSettingPrismaModel {
  return { user_id: setting.userId, time_zone: setting.timeZone };
}
