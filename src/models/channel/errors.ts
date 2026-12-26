import type { z } from 'zod';

/** Input for a channel operation did not pass validation. */
export class ChannelValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'ChannelValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid channel input: ${cause.message}`, { cause });
  }
}

/** There is no channel with the asked id. */
export class ChannelNotFoundError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'ChannelNotFoundError';

  /**
   * Reports the missing channel.
   *
   * @param id The id that was asked for.
   */
  constructor(
    /** The snowflake under which no channel is recorded. */
    readonly id: string,
  ) {
    super(`No channel with id ${id}.`);
  }
}
