import type { z } from 'zod';

/** Input for an operation on the blocks of `vocab_fts` did not pass validation. */
export class VocabFtsDataValidationError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabFtsDataValidationError';

  /**
   * Wraps a failed validation.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid vocab_fts_data input: ${cause.message}`, { cause });
  }
}

/** There is no block with the asked id. */
export class VocabFtsDataNotFoundError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabFtsDataNotFoundError';

  /**
   * Reports a missing block.
   *
   * @param id The id that was asked for.
   */
  constructor(
    /** The rowid that matched no block. */
    readonly id: bigint,
  ) {
    super(`No vocab_fts_data block with id ${id}.`);
  }
}
