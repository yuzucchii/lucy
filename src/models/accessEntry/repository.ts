import type { Prisma } from '../../generated/prisma/client';
import type { AccessEntry, SubjectKind } from './domain';
import { toAccessEntry } from './mapper';
import type { AccessEntryPrismaModel } from './prisma';
import { toAccessEntryPrisma } from './reverseMapper';

/**
 * Writes an entry, replacing what is stored for the same person or role.
 *
 * @param db The connection.
 * @param entry The entry.
 * @returns Once it is written.
 */
export async function upsertAccessEntry(db: Prisma.TransactionClient, entry: AccessEntry): Promise<void> {
  const row = toAccessEntryPrisma(entry);
  const { subject_kind, subject_id } = row;
  await db.access_entries.upsert({
    where: { subject_kind_subject_id: { subject_kind, subject_id } },
    create: row,
    update: row,
  });
}

/**
 * Removes the entry of a person or role.
 *
 * @param db The connection.
 * @param subjectKind Whether it is a person or a role.
 * @param subjectId The person or role.
 * @returns How many rows were removed, 0 or 1.
 */
export async function deleteAccessEntryBySubject(
  db: Prisma.TransactionClient,
  subjectKind: SubjectKind,
  subjectId: string,
): Promise<number> {
  const { count } = await db.access_entries.deleteMany({
    where: { subject_kind: subjectKind, subject_id: subjectId },
  });
  return count;
}

/**
 * Reads all entries.
 *
 * @param db The connection.
 * @returns The entries, oldest first, and by kind and id among those added at the same time.
 */
export async function findAccessEntries(db: Prisma.TransactionClient): Promise<AccessEntry[]> {
  const rows = await db.access_entries.findMany({
    orderBy: [{ added_at: 'asc' }, { subject_kind: 'asc' }, { subject_id: 'asc' }],
  });
  return rows.map((row: AccessEntryPrismaModel): AccessEntry => toAccessEntry(row));
}

/**
 * Counts the entries.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function countAccessEntries(db: Prisma.TransactionClient): Promise<number> {
  return db.access_entries.count();
}
