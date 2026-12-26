import type { Prisma } from '../../generated/prisma/client';
import type { Profile } from './domain';
import { toProfile } from './mapper';
import type { ProfilePrismaModel } from './prisma';
import { toProfilePrisma } from './reverseMapper';

/**
 * Writes a profile's entry, replacing the one of the same person.
 *
 * @param db The connection.
 * @param profile The profile.
 * @returns Once it is written.
 */
export async function upsertProfile(db: Prisma.TransactionClient, profile: Profile): Promise<void> {
  const row = toProfilePrisma(profile);
  await db.profiles.upsert({ where: { user_id: row.user_id }, create: row, update: row });
}

/**
 * Removes a profile's entry.
 *
 * @param db The connection.
 * @param userId The person.
 * @returns How many rows were removed, 0 or 1.
 */
export async function deleteProfileByUserId(db: Prisma.TransactionClient, userId: string): Promise<number> {
  const { count } = await db.profiles.deleteMany({ where: { user_id: userId } });
  return count;
}

/**
 * Reads all profile entries.
 *
 * @param db The connection.
 * @returns The profiles, by user id.
 */
export async function findProfiles(db: Prisma.TransactionClient): Promise<Profile[]> {
  const rows = await db.profiles.findMany({ orderBy: { user_id: 'asc' } });
  return rows.map((row: ProfilePrismaModel): Profile => toProfile(row));
}

/**
 * Counts the profiles.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function countProfiles(db: Prisma.TransactionClient): Promise<number> {
  return db.profiles.count();
}
