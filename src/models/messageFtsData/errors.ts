import type { z } from 'zod';

/** Input for an operation on the blocks of `messages_fts` did not pass validation. */
export class MessageFtsDataValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'MessageFtsDataValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid messages_fts_data input: ${cause.message}`, { cause });
  }
}

/** There is no block with the asked id. */
export class MessageFtsDataNotFoundError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'MessageFtsDataNotFoundError';

  /**
   * Reports the missing block.
   *
   * @param id The id that was asked for.
   */
  constructor(
    /** The rowid under which no block is stored. */
    readonly id: bigint,
  ) {
    super(`No messages_fts_data block with id ${id}.`);
  }
}
