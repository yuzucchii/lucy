import type { z } from 'zod';

/** Input for a reminder operation did not pass validation. */
export class ReminderValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'ReminderValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid reminder input: ${cause.message}`, { cause });
  }
}

/** A row of `reminders` did not have the expected shape. */
export class ReminderDataError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'ReminderDataError';

  /**
   * Reports the unreadable row.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Unexpected row in reminders: ${cause.message}`, { cause });
  }
}
