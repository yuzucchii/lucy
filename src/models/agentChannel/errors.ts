import type { z } from 'zod';

/** Input for an agent channel operation did not pass validation. */
export class AgentChannelValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'AgentChannelValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid agent channel input: ${cause.message}`, { cause });
  }
}
