import type { Prisma } from '../../generated/prisma/client';
import type { PersonSetting } from './domain';
import { toPersonSetting } from './mapper';
import { toPersonSettingPrisma } from './reverseMapper';

/**
 * Writes a person's settings, replacing what is stored for them.
 *
 * @param db The connection.
 * @param setting The settings.
 * @returns Once they are written.
 */
export async function upsertPersonSetting(db: Prisma.TransactionClient, setting: PersonSetting): Promise<void> {
  const row = toPersonSettingPrisma(setting);
  await db.person_settings.upsert({ where: { user_id: row.user_id }, create: row, update: row });
}

/**
 * Reads a person's settings.
 *
 * @param db The connection.
 * @param userId The person.
 * @returns The settings, or undefined when they set nothing.
 */
export async function findPersonSettingByUserId(
  db: Prisma.TransactionClient,
  userId: string,
): Promise<PersonSetting | undefined> {
  const row = await db.person_settings.findUnique({ where: { user_id: userId } });
  return row ? toPersonSetting(row) : undefined;
}

/**
 * Removes a person's settings.
 *
 * @param db The connection.
 * @param userId The person.
 * @returns How many rows were removed, 0 or 1.
 */
export async function deletePersonSettingByUserId(db: Prisma.TransactionClient, userId: string): Promise<number> {
  const { count } = await db.person_settings.deleteMany({ where: { user_id: userId } });
  return count;
}

/**
 * Counts the people with settings.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function countPersonSettings(db: Prisma.TransactionClient): Promise<number> {
  return db.person_settings.count();
}
