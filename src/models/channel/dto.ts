/** A channel to record, or to record again. */
export interface SaveChannelInput {
  /** The snowflake of the channel or thread, in decimal. */
  readonly id: string;
  /** The snowflake of the server it belongs to. */
  readonly guildId: string;
  /** Set for threads: the channel whose permissions apply. */
  readonly threadParentId: string | null;
  /** Whether it is a thread that only its members and moderators may read. */
  readonly privateThread: boolean;
}

/** One channel by its id. */
export interface FindChannelInput {
  /** The channel's snowflake, in decimal. */
  readonly id: string;
}

/** The channels of a server. */
export interface FindChannelsByGuildInput {
  /** The server's snowflake, in decimal. */
  readonly guildId: string;
}

/** Channels to remove. */
export interface RemoveChannelsInput {
  /** The snowflakes of the channels; unknown ones are skipped. */
  readonly ids: readonly string[];
}

/** One channel with its latest messages. */
export interface FindChannelWithMessagesInput {
  /** The channel's snowflake, in decimal. */
  readonly id: string;
  /** The most messages to read. */
  readonly limit: number;
}
