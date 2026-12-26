import type { ChannelSync } from '../channelSync/domain';
import type { Message } from '../message/domain';

/** The channel a thread belongs to, loaded or not. Undefined: not a thread, or the parent is not recorded. */
export type ChannelThreadParentRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: Channel | undefined };

/** The threads of a channel, loaded or not. */
export type ChannelThreadsRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: readonly Channel[] };

/** How far a channel's history has been read, loaded or not. */
export type ChannelSyncStateRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: ChannelSync | undefined };

/** The stored messages of a channel, loaded or not. */
export type ChannelMessagesRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: readonly Message[] };

/** What is needed to check who may read a channel's messages. */
export interface Channel {
  /** The Discord snowflake of the channel or thread, in decimal. */
  readonly id: string;
  /** The snowflake of the server it belongs to. */
  readonly guildId: string;
  /** Set for threads: the channel whose permissions apply. */
  readonly threadParentId: string | null;
  /** Whether it is a thread that only its members and moderators may read. */
  readonly privateThread: boolean;
  /** The channel it is a thread of, once loaded. */
  readonly threadParent: ChannelThreadParentRelation;
  /** The recorded threads under it, once loaded. */
  readonly threads: ChannelThreadsRelation;
  /** How far its history has been read, once loaded. */
  readonly sync: ChannelSyncStateRelation;
  /** Its stored messages, once loaded. */
  readonly messages: ChannelMessagesRelation;
}

/** A channel whose parent has been read. */
export interface ChannelWithThreadParent extends Channel {
  /** The channel it is a thread of; undefined when it is no thread or the parent is not recorded. */
  readonly threadParent: { readonly loaded: true; readonly value: Channel | undefined };
}

/** A channel whose threads have been read. */
export interface ChannelWithThreads extends Channel {
  /** The recorded threads under it, by ascending id. */
  readonly threads: { readonly loaded: true; readonly value: readonly Channel[] };
}

/** A channel whose history state has been read. */
export interface ChannelWithSync extends Channel {
  /** How far its history has been read; undefined when none of it has been. */
  readonly sync: { readonly loaded: true; readonly value: ChannelSync | undefined };
}

/** A channel whose latest messages have been read. */
export interface ChannelWithMessages extends Channel {
  /** The latest stored messages up to the asked number, oldest first. */
  readonly messages: { readonly loaded: true; readonly value: readonly Message[] };
}
