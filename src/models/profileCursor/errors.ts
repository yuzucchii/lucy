import type { z } from 'zod';

/** Input for a profile cursor operation did not pass validation. */
export class ProfileCursorValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'ProfileCursorValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid profile cursor input: ${cause.message}`, { cause });
  }
}
