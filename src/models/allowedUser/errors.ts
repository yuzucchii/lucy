import type { z } from 'zod';

/** Input for an allowed user operation did not pass validation. */
export class AllowedUserValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'AllowedUserValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid allowed user input: ${cause.message}`, { cause });
  }
}

/** A row of `allowed_users` did not have the expected shape. */
export class AllowedUserDataError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'AllowedUserDataError';

  /**
   * Reports the unreadable row.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Unexpected row in allowed_users: ${cause.message}`, { cause });
  }
}
