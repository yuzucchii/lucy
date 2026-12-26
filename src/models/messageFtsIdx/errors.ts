import type { z } from 'zod';

/** Input for an operation on the term index of `messages_fts` did not pass validation. */
export class MessageFtsIdxValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'MessageFtsIdxValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid messages_fts_idx input: ${cause.message}`, { cause });
  }
}

/** A row of `messages_fts_idx` did not have the expected shape. */
export class MessageFtsIdxDataError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'MessageFtsIdxDataError';

  /**
   * Reports the unreadable row.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Unexpected row in messages_fts_idx: ${cause.message}`, { cause });
  }
}

/** There is no entry with the asked segment and term. */
export class MessageFtsIdxNotFoundError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'MessageFtsIdxNotFoundError';

  /**
   * Reports the missing entry.
   *
   * @param segid The segment that was asked for.
   * @param term The term that was asked for.
   */
  constructor(
    /** The segment that was searched. */
    readonly segid: number,
    /** The bytes no entry of the segment has as its term. */
    readonly term: Uint8Array,
  ) {
    super(`No messages_fts_idx entry in segment ${segid} with term 0x${Buffer.from(term).toString('hex')}.`);
  }
}
