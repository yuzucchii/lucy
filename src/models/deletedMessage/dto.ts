/** Messages that were deleted on Discord. */
export interface RememberDeletedMessagesInput {
  /** The snowflakes of the deleted messages, stored or not. */
  readonly ids: readonly string[];
}

/** Messages to check for deletion. */
export interface FindDeletedMessagesInput {
  /** The snowflakes to check. */
  readonly ids: readonly string[];
}

/** One message by its id. */
export interface FindDeletedMessageInput {
  /** The message's snowflake, in decimal. */
  readonly id: string;
}
