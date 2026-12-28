import type { AuditEvent } from './domain';

/** Something that just happened. The database numbers it. */
export type AddAuditEventInput = Omit<AuditEvent, 'id'>;

/** The events that happened last. */
export interface FindLatestAuditEventsInput {
  /** The most events to return. */
  readonly limit: number;
}

/** Events that are old enough to forget. */
export interface RemoveAuditEventsBeforeInput {
  /** Events from before this time are removed, in milliseconds since 1970. */
  readonly at: number;
}
