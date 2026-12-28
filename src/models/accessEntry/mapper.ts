import type { AccessEntry } from './domain';
import { AccessEntryDataError } from './errors';
import type { AccessEntryPrismaModel } from './prisma';
import { accessEntryColumnsSchema } from './schema';

/**
 * Maps a stored row to the domain type. Permissions this version does not know are left out of both lists.
 *
 * @param row The row.
 * @returns The entry.
 */
export function toAccessEntry(row: AccessEntryPrismaModel): AccessEntry {
  // Prisma types these columns as any text.
  const { subject_kind, level, granted, withheld } = row;
  const parsed = accessEntryColumnsSchema.safeParse({ subject_kind, level, granted, withheld });
  if (!parsed.success) throw new AccessEntryDataError(parsed.error);
  return {
    subjectKind: parsed.data.subject_kind,
    subjectId: row.subject_id,
    guildId: row.guild_id,
    level: parsed.data.level,
    granted: parsed.data.granted,
    withheld: parsed.data.withheld,
    dailyQuestions: row.daily_questions,
    expiresAt: row.expires_at === null ? null : Number(row.expires_at),
    addedBy: row.added_by,
    addedAt: Number(row.added_at),
  };
}
