import type { z } from 'zod';

/** Input for an operation on the settings of `messages_fts` did not pass validation. */
export class MessageFtsConfigValidationError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'MessageFtsConfigValidationError';

  /**
   * Reports the refused input.
   *
   * @param cause What Zod found.
   */
  constructor(cause: z.ZodError) {
    super(`Invalid messages_fts_config input: ${cause.message}`, { cause });
  }
}

/** There is no setting with the asked name. */
export class MessageFtsConfigNotFoundError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'MessageFtsConfigNotFoundError';

  /**
   * Reports the missing setting.
   *
   * @param key The name that was asked for.
   */
  constructor(
    /** The name under which FTS5 stores no setting. */
    readonly key: string,
  ) {
    super(`No messages_fts_config setting named ${key}.`);
  }
}
