import type { z } from 'zod';

/** Input for a knowledge note operation did not pass validation. */
export class KnowledgeNoteValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'KnowledgeNoteValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid knowledge note input: ${cause.message}`, { cause });
  }
}

/** A note that was to be changed is not there. */
export class KnowledgeNoteMissingError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'KnowledgeNoteMissingError';

  /**
   * Reports the missing note.
   *
   * @param id Its number.
   */
  constructor(id: number) {
    super(`That server has no knowledge note ${id}.`);
  }
}
