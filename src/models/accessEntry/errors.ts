import type { z } from 'zod';

/** Input for an access entry operation did not pass validation. */
export class AccessEntryValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'AccessEntryValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid access entry input: ${cause.message}`, { cause });
  }
}

/** A row of `access_entries` did not have the expected shape. */
export class AccessEntryDataError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'AccessEntryDataError';

  /**
   * Reports the unreadable row.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Unexpected row in access_entries: ${cause.message}`, { cause });
  }
}
