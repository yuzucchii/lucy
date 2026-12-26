import type { Channel } from '../channel/domain';

/** The channel of a history state, loaded or not. Undefined: the channel is not recorded. */
export type ChannelSyncChannelRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: Channel | undefined };

/** The stretch of a channel's history that has been read without gaps. */
export interface ChannelSync {
  /** The snowflake of the channel or thread the stretch is in. */
  readonly channelId: string;
  /** Snowflake of the newest message read. */
  readonly newestId: string;
  /** Snowflake of the oldest message read. */
  readonly oldestId: string;
  /** Whether the channel's first message has been read. */
  readonly reachedStart: boolean;
  /** The channel the stretch is in, once loaded. */
  readonly channel: ChannelSyncChannelRelation;
}

/** A history state whose channel has been read. */
export interface ChannelSyncWithChannel extends ChannelSync {
  /** The channel the stretch is in; undefined when it is not recorded. */
  readonly channel: { readonly loaded: true; readonly value: Channel | undefined };
}
