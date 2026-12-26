import type { z } from 'zod';

/** Input for a lucy channel operation did not pass validation. */
export class LucyChannelValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'LucyChannelValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid lucy channel input: ${cause.message}`, { cause });
  }
}
