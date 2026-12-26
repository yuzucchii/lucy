/** The new position in a channel. */
export interface SaveProfileCursorInput {
  /** The snowflake of the channel or thread. */
  readonly channelId: string;
  /** The snowflake of the last message profiles have been made from. */
  readonly messageId: string;
}

/** The position in one channel. */
export interface FindProfileCursorInput {
  /** The snowflake of the channel or thread. */
  readonly channelId: string;
}
