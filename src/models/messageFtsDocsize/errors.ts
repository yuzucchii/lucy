import type { z } from 'zod';

/** Input for a message size operation did not pass validation. */
export class MessageFtsDocsizeValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'MessageFtsDocsizeValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid message size input: ${cause.message}`, { cause });
  }
}

/** There is no entry with the asked id. */
export class MessageFtsDocsizeNotFoundError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'MessageFtsDocsizeNotFoundError';

  /**
   * Reports the missing entry.
   *
   * @param id The id that was asked for.
   */
  constructor(
    /** The message id for which FTS5 recorded no size. */
    readonly id: string,
  ) {
    super(`No message size entry with id ${id}.`);
  }
}
