import type { z } from 'zod';

/** Input for an operation on a person's settings did not pass validation. */
export class PersonSettingValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'PersonSettingValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid person setting input: ${cause.message}`, { cause });
  }
}
