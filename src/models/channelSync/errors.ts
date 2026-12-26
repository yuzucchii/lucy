import type { z } from 'zod';

/** Input for a history state operation did not pass validation. */
export class ChannelSyncValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'ChannelSyncValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid history state input: ${cause.message}`, { cause });
  }
}

/** There is no history state for the asked channel. */
export class ChannelSyncNotFoundError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'ChannelSyncNotFoundError';

  /**
   * Reports the missing state.
   *
   * @param channelId The channel that was asked for.
   */
  constructor(
    /** The snowflake of the channel none of whose history is recorded as read. */
    readonly channelId: string,
  ) {
    super(`No history state for channel ${channelId}.`);
  }
}
