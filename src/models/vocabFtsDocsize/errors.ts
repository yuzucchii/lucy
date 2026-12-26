import type { z } from 'zod';

/** Input for a word size operation did not pass validation. */
export class VocabFtsDocsizeValidationError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabFtsDocsizeValidationError';

  /**
   * Wraps a failed validation.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid word size input: ${cause.message}`, { cause });
  }
}

/** A row of `vocab_fts_docsize` did not have the expected shape. */
export class VocabFtsDocsizeDataError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabFtsDocsizeDataError';

  /**
   * Wraps the failed check of a row.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Unexpected row in vocab_fts_docsize: ${cause.message}`, { cause });
  }
}

/** There is no entry with the asked id. */
export class VocabFtsDocsizeNotFoundError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabFtsDocsizeNotFoundError';

  /**
   * Reports a missing entry.
   *
   * @param id The id that was asked for.
   */
  constructor(
    /** The word id that matched no entry. */
    readonly id: number,
  ) {
    super(`No word size entry with id ${id}.`);
  }
}
