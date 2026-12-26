/** How far into a channel profiles have been made. */
export interface ProfileCursor {
  /** The snowflake of the channel or thread. */
  readonly channelId: string;
  /** The snowflake of the last message profiles have been made from. */
  readonly messageId: string;
}
