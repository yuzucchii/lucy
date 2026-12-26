import type { ProfileOptOut } from './domain';
import type { ProfileOptOutPrismaModel } from './prisma';

/**
 * Maps an opt-out back to the row it is stored as.
 *
 * @param optOut The value.
 * @returns The row.
 */
export function toProfileOptOutPrisma(optOut: ProfileOptOut): ProfileOptOutPrismaModel {
  return { user_id: optOut.userId, opted_out_at: BigInt(optOut.optedOutAt) };
}
