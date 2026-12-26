import type { z } from 'zod';

/** Input for a profile opt-out operation did not pass validation. */
export class ProfileOptOutValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'ProfileOptOutValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid profile opt-out input: ${cause.message}`, { cause });
  }
}
