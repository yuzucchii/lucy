import type { Prisma } from '../../generated/prisma/client';
import type { ProfileOptOut } from './domain';
import { toProfileOptOut } from './mapper';
import { toProfileOptOutPrisma } from './reverseMapper';

/**
 * Stores an opt-out unless the person has one already.
 *
 * @param db The connection.
 * @param optOut The opt-out.
 * @returns The stored opt-out: the earlier one when there was one.
 */
export async function addProfileOptOut(
  db: Prisma.TransactionClient,
  optOut: ProfileOptOut,
): Promise<ProfileOptOut> {
  const row = toProfileOptOutPrisma(optOut);
  // An empty update keeps the first time.
  const stored = await db.profile_opt_outs.upsert({ where: { user_id: row.user_id }, create: row, update: {} });
  return toProfileOptOut(stored);
}

/**
 * Reads the opt-out of a person.
 *
 * @param db The connection.
 * @param userId The person.
 * @returns The opt-out, or undefined.
 */
export async function findProfileOptOutByUserId(
  db: Prisma.TransactionClient,
  userId: string,
): Promise<ProfileOptOut | undefined> {
  const row = await db.profile_opt_outs.findUnique({ where: { user_id: userId } });
  return row ? toProfileOptOut(row) : undefined;
}

/**
 * Counts the opt-outs.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function countProfileOptOuts(db: Prisma.TransactionClient): Promise<number> {
  return db.profile_opt_outs.count();
}
