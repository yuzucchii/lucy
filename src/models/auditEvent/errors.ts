import type { z } from 'zod';

/** Input for an audit event operation did not pass validation. */
export class AuditEventValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'AuditEventValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid audit event input: ${cause.message}`, { cause });
  }
}

/** A row of `audit_events` did not have the expected shape. */
export class AuditEventDataError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'AuditEventDataError';

  /**
   * Reports the unreadable row.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Unexpected row in audit_events: ${cause.message}`, { cause });
  }
}
