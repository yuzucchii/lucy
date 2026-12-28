import type { AccessEntry } from './domain';
import type { AccessEntryPrismaModel } from './prisma';

/**
 * Maps an entry back to the row it is stored as.
 *
 * @param entry The entry.
 * @returns The row.
 */
export function toAccessEntryPrisma(entry: AccessEntry): AccessEntryPrismaModel {
  return {
    subject_kind: entry.subjectKind,
    subject_id: entry.subjectId,
    guild_id: entry.guildId,
    level: entry.level,
    granted: JSON.stringify(entry.granted),
    withheld: JSON.stringify(entry.withheld),
    daily_questions: entry.dailyQuestions,
    expires_at: entry.expiresAt === null ? null : BigInt(entry.expiresAt),
    added_by: entry.addedBy,
    added_at: BigInt(entry.addedAt),
  };
}
