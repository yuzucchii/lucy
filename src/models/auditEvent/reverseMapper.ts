import type { AddAuditEventInput } from './dto';
import type { AuditEventPrismaModel } from './prisma';

/**
 * Maps a new event to the row it is stored as. The database adds the number.
 *
 * @param event The event.
 * @returns The row without its id.
 */
export function toNewAuditEventPrisma(event: AddAuditEventInput): Omit<AuditEventPrismaModel, 'id'> {
  return {
    at: BigInt(event.at),
    actor_id: event.actorId,
    action: event.action,
    subject: event.subject,
    detail: event.detail,
  };
}
