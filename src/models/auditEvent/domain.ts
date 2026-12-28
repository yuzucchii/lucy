/** What the audit trail records. */
export const AUDIT_ACTIONS = [
  'access-added',
  'access-changed',
  'access-removed',
  'ran',
  'started',
  'pushed',
  'approved',
  'denied',
] as const;

/** One of {@link AUDIT_ACTIONS}. */
export type AuditAction = (typeof AUDIT_ACTIONS)[number];

/** Something someone did with the bot that the owner may want to look up. */
export interface AuditEvent {
  /** Its number: a later event has a higher one. */
  readonly id: number;
  /** When it happened, in milliseconds since 1970. */
  readonly at: number;
  /** The Discord snowflake of who did it. */
  readonly actorId: string;
  /** What they did. */
  readonly action: AuditAction;
  /** What or whom they did it to. */
  readonly subject: string;
  /** What else is worth knowing about it; may be empty. */
  readonly detail: string;
}
