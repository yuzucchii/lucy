import type { Prisma } from '../../generated/prisma/client';
import type { AuditEvent } from './domain';
import type { AddAuditEventInput } from './dto';
import { toAuditEvent } from './mapper';
import type { AuditEventPrismaModel } from './prisma';
import { toNewAuditEventPrisma } from './reverseMapper';

/**
 * Writes a new event.
 *
 * @param db The connection.
 * @param event The event, without a number.
 * @returns The event with its number.
 */
export async function insertAuditEvent(db: Prisma.TransactionClient, event: AddAuditEventInput): Promise<AuditEvent> {
  return toAuditEvent(await db.audit_events.create({ data: toNewAuditEventPrisma(event) }));
}

/**
 * Reads the events that happened last.
 *
 * @param db The connection.
 * @param limit The most events to read.
 * @returns The events, newest first, and the last recorded first among those of the same time.
 */
export async function findLatestAuditEvents(db: Prisma.TransactionClient, limit: number): Promise<AuditEvent[]> {
  const rows = await db.audit_events.findMany({ orderBy: [{ at: 'desc' }, { id: 'desc' }], take: limit });
  return rows.map((row: AuditEventPrismaModel): AuditEvent => toAuditEvent(row));
}

/**
 * Removes the events from before a time.
 *
 * @param db The connection.
 * @param at The time, in milliseconds since 1970. An event of exactly this time stays.
 * @returns How many were removed.
 */
export async function deleteAuditEventsBefore(db: Prisma.TransactionClient, at: number): Promise<number> {
  const { count } = await db.audit_events.deleteMany({ where: { at: { lt: BigInt(at) } } });
  return count;
}

/**
 * Counts the events.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function countAuditEvents(db: Prisma.TransactionClient): Promise<number> {
  return db.audit_events.count();
}
