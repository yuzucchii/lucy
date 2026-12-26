import type { z } from 'zod';

/** Input for a vocabulary operation did not pass validation. */
export class VocabValidationError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabValidationError';

  /**
   * Wraps a failed validation.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid vocabulary input: ${cause.message}`, { cause });
  }
}

/** A row of `vocab` did not have the expected shape. */
export class VocabDataError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabDataError';

  /**
   * Wraps the failed check of a row.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Unexpected row in vocab: ${cause.message}`, { cause });
  }
}

/** There is no word with the asked id. */
export class VocabNotFoundError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabNotFoundError';

  /**
   * Reports a missing word.
   *
   * @param id The id that was asked for.
   */
  constructor(
    /** The key that matched no row. */
    readonly id: number,
  ) {
    super(`No word with id ${id}.`);
  }
}
