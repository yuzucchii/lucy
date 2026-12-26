import type { z } from 'zod';

/** Input for a word index operation did not pass validation. */
export class VocabFtsValidationError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabFtsValidationError';

  /**
   * Wraps a failed validation.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid word index input: ${cause.message}`, { cause });
  }
}

/** A row of `vocab_fts` did not have the expected shape. */
export class VocabFtsDataError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabFtsDataError';

  /**
   * Wraps the failed check of a row.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Unexpected row in vocab_fts: ${cause.message}`, { cause });
  }
}

/** There is no entry with the asked rowid. */
export class VocabFtsNotFoundError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabFtsNotFoundError';

  /**
   * Reports a missing entry.
   *
   * @param rowid The rowid that was asked for.
   */
  constructor(
    /** The word id that matched no entry. */
    readonly rowid: number,
  ) {
    super(`No word index entry with rowid ${rowid}.`);
  }
}
