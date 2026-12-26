import type { Prisma } from '../../generated/prisma/client';
import type { AllowedUser } from './domain';
import { toAllowedUser } from './mapper';
import type { AllowedUserPrismaModel } from './prisma';
import { toAllowedUserPrisma } from './reverseMapper';

/**
 * Writes an allowed user, replacing what is stored for the same person.
 *
 * @param db The connection.
 * @param user The allowed user.
 * @returns Once it is written.
 */
export async function upsertAllowedUser(db: Prisma.TransactionClient, user: AllowedUser): Promise<void> {
  const row = toAllowedUserPrisma(user);
  await db.allowed_users.upsert({ where: { user_id: row.user_id }, create: row, update: row });
}

/**
 * Removes an allowed user.
 *
 * @param db The connection.
 * @param userId The person.
 * @returns How many rows were removed, 0 or 1.
 */
export async function deleteAllowedUserByUserId(db: Prisma.TransactionClient, userId: string): Promise<number> {
  const { count } = await db.allowed_users.deleteMany({ where: { user_id: userId } });
  return count;
}

/**
 * Reads all allowed users.
 *
 * @param db The connection.
 * @returns The users, the first added first, and by id among those added at the same time.
 */
export async function findAllowedUsers(db: Prisma.TransactionClient): Promise<AllowedUser[]> {
  const rows = await db.allowed_users.findMany({ orderBy: [{ added_at: 'asc' }, { user_id: 'asc' }] });
  return rows.map((row: AllowedUserPrismaModel): AllowedUser => toAllowedUser(row));
}

/**
 * Counts the allowed users.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function countAllowedUsers(db: Prisma.TransactionClient): Promise<number> {
  return db.allowed_users.count();
}
