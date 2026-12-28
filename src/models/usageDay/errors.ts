import type { z } from 'zod';

/** Input for a usage operation did not pass validation. */
export class UsageDayValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'UsageDayValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid usage input: ${cause.message}`, { cause });
  }
}

/** A row of `usage_days` did not have the expected shape. */
export class UsageDayDataError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'UsageDayDataError';

  /**
   * Reports the unreadable row.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Unexpected row in usage_days: ${cause.message}`, { cause });
  }
}
