import type { z } from 'zod';

/** Input for a command registration operation did not pass validation. */
export class CommandRegistrationValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'CommandRegistrationValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid command registration input: ${cause.message}`, { cause });
  }
}
