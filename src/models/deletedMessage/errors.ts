import type { z } from 'zod';

/** Input for a deleted message operation did not pass validation. */
export class DeletedMessageValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'DeletedMessageValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid deleted message input: ${cause.message}`, { cause });
  }
}

/** A row of `deleted_messages` did not have the expected shape. */
export class DeletedMessageDataError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'DeletedMessageDataError';

  /**
   * Reports the unreadable row.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Unexpected row in deleted_messages: ${cause.message}`, { cause });
  }
}

/** The asked message is not among the deleted ones. */
export class DeletedMessageNotFoundError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'DeletedMessageNotFoundError';

  /**
   * Reports the missing record.
   *
   * @param id The id that was asked for.
   */
  constructor(
    /** The snowflake that is not recorded as deleted. */
    readonly id: string,
  ) {
    super(`No deleted message with id ${id}.`);
  }
}
