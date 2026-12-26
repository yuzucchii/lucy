import type { z } from 'zod';

/** Input for a message operation did not pass validation. */
export class MessageValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'MessageValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid message input: ${cause.message}`, { cause });
  }
}

/** A row of `messages` did not have the expected shape. */
export class MessageDataError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'MessageDataError';

  /**
   * Reports the unreadable row.
   *
   * @param cause What was wrong with it.
   */
  constructor(cause: Error) {
    super(`Unexpected row in messages: ${cause.message}`, { cause });
  }
}

/** There is no message with the asked id. */
export class MessageNotFoundError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'MessageNotFoundError';

  /**
   * Reports the missing message.
   *
   * @param id The id that was asked for.
   */
  constructor(
    /** The snowflake under which nothing is stored. */
    readonly id: string,
  ) {
    super(`No message with id ${id}.`);
  }
}
