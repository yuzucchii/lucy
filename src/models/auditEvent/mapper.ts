import type { AuditEvent } from './domain';
import { AuditEventDataError } from './errors';
import type { AuditEventPrismaModel } from './prisma';
import { auditActionSchema } from './schema';

/**
 * Maps a stored row to the domain type.
 *
 * @param row The row.
 * @returns The event.
 */
export function toAuditEvent(row: AuditEventPrismaModel): AuditEvent {
  // Prisma types the column as any text.
  const action = auditActionSchema.safeParse(row.action);
  if (!action.success) throw new AuditEventDataError(action.error);
  return {
    id: row.id,
    at: Number(row.at),
    actorId: row.actor_id,
    action: action.data,
    subject: row.subject,
    detail: row.detail,
  };
}
