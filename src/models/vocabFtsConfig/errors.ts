import type { z } from 'zod';

/** Input for an operation on the settings of `vocab_fts` did not pass validation. */
export class VocabFtsConfigValidationError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabFtsConfigValidationError';

  /**
   * Wraps a failed validation.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid vocab_fts_config input: ${cause.message}`, { cause });
  }
}

/** There is no setting with the asked name. */
export class VocabFtsConfigNotFoundError extends Error {
  /** Tells this error apart from others in logs and checks. */
  override readonly name = 'VocabFtsConfigNotFoundError';

  /**
   * Reports a missing setting.
   *
   * @param key The name that was asked for.
   */
  constructor(
    /** The name that matched no setting. */
    readonly key: string,
  ) {
    super(`No vocab_fts_config setting named ${key}.`);
  }
}
