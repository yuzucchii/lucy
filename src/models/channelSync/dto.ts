/** The whole history state of a channel. */
export interface SaveChannelSyncInput {
  /** The snowflake of the channel or thread. */
  readonly channelId: string;
  /** The snowflake of the newest message read. */
  readonly newestId: string;
  /** The snowflake of the oldest message read. */
  readonly oldestId: string;
  /** Whether the channel's first message has been read. */
  readonly reachedStart: boolean;
}

/** The parts of a history state to change. What is left out keeps its stored value. */
export interface ChannelSyncChanges {
  /** The snowflake now at the newest end. */
  readonly newestId?: string | undefined;
  /** The snowflake now at the oldest end. */
  readonly oldestId?: string | undefined;
  /** Whether the channel's first message has now been read. */
  readonly reachedStart?: boolean | undefined;
}

/** A change to the history state of one channel. */
export interface UpdateChannelSyncInput {
  /** The snowflake of the channel whose state changes. */
  readonly channelId: string;
  /** The snowflake now at the newest end; left out to keep it. */
  readonly newestId?: string | undefined;
  /** The snowflake now at the oldest end; left out to keep it. */
  readonly oldestId?: string | undefined;
  /** Whether the channel's first message has now been read; left out to keep it. */
  readonly reachedStart?: boolean | undefined;
}

/** The history state of one channel. */
export interface FindChannelSyncInput {
  /** The snowflake of the channel or thread. */
  readonly channelId: string;
}

/** A message that moves the newest end of a history state. */
export interface AdvanceChannelSyncInput {
  /** The snowflake of the channel the message is in. */
  readonly channelId: string;
  /** The message's snowflake; ignored when it is not newer than the stored end. */
  readonly messageId: string;
}

/** Channels whose history states are to be removed. */
export interface RemoveChannelSyncsInput {
  /** The snowflakes of the channels and threads. */
  readonly channelIds: readonly string[];
}
