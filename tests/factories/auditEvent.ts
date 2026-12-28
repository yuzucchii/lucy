import type { AuditEvent } from '../../src/models/auditEvent/domain';

/**
 * An audit event as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The event.
 */
export function makeAuditEvent(overrides: Partial<AuditEvent> = {}): AuditEvent {
  return {
    id: 1,
    at: 1_767_225_600_000,
    actorId: '800000000000000003',
    action: 'access-added',
    subject: '800000000000000001',
    detail: 'member',
    ...overrides,
  };
}
