import type { z } from 'zod';

/** Input for a profile operation did not pass validation. */
export class ProfileValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'ProfileValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid profile input: ${cause.message}`, { cause });
  }
}
