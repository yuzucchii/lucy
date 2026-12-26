import type { z } from 'zod';

/** Input for an operation on the term index of `vocab_fts` did not pass validation. */
export class VocabFtsIdxValidationError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabFtsIdxValidationError';

  /**
   * Wraps a failed validation.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid vocab_fts_idx input: ${cause.message}`, { cause });
  }
}

/** A row of `vocab_fts_idx` did not have the expected shape. */
export class VocabFtsIdxDataError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabFtsIdxDataError';

  /**
   * Wraps the failed check of a row.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Unexpected row in vocab_fts_idx: ${cause.message}`, { cause });
  }
}

/** There is no entry with the asked segment and term. */
export class VocabFtsIdxNotFoundError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabFtsIdxNotFoundError';

  /**
   * Reports a missing entry.
   *
   * @param segid The segment that was asked for.
   * @param term The term that was asked for.
   */
  constructor(
    /** The segment that was searched. */
    readonly segid: number,
    /** The key bytes that matched no entry there. */
    readonly term: Uint8Array,
  ) {
    super(`No vocab_fts_idx entry in segment ${segid} with term 0x${Buffer.from(term).toString('hex')}.`);
  }
}
