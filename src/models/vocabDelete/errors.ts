import type { z } from 'zod';

/** Input for a deletion variant operation did not pass validation. */
export class VocabDeleteValidationError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabDeleteValidationError';

  /**
   * Wraps a failed validation.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid deletion variant input: ${cause.message}`, { cause });
  }
}

/** A row of `vocab_deletes` did not have the expected shape. */
export class VocabDeleteDataError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabDeleteDataError';

  /**
   * Wraps the failed check of a row.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Unexpected row in vocab_deletes: ${cause.message}`, { cause });
  }
}

/** The asked variant of the asked word is not stored. */
export class VocabDeleteNotFoundError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabDeleteNotFoundError';

  /**
   * Reports a missing entry.
   *
   * @param variant The variant that was asked for.
   * @param wordId The id of its word.
   */
  constructor(
    /** The shortened text that was searched. */
    readonly variant: string,
    /** The word it was searched for. */
    readonly wordId: number,
  ) {
    super(`No variant "${variant}" of word ${wordId}.`);
  }
}
