import type { z } from 'zod';

/** Input for a message index operation did not pass validation. */
export class MessageFtsValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'MessageFtsValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid message index input: ${cause.message}`, { cause });
  }
}

/** A row read from `messages_fts` did not have the expected shape. */
export class MessageFtsDataError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'MessageFtsDataError';

  /**
   * Reports the unreadable row.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Unexpected row from messages_fts: ${cause.message}`, { cause });
  }
}

/** There is no entry with the asked rowid. */
export class MessageFtsNotFoundError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'MessageFtsNotFoundError';

  /**
   * Reports the missing entry.
   *
   * @param rowid The rowid that was asked for.
   */
  constructor(
    /** The message id under which nothing is indexed. */
    readonly rowid: string,
  ) {
    super(`No message index entry with rowid ${rowid}.`);
  }
}
