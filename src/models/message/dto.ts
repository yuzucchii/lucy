import type { MessageAttachment } from './domain';

/** A message as it arrives from Discord, to be stored or to replace an older version. */
export interface SaveMessageInput {
  /** The message's snowflake, in decimal. */
  readonly id: string;
  /** The snowflake of the server it was sent in. */
  readonly guildId: string;
  /** The snowflake of the channel or thread it was sent in. */
  readonly channelId: string;
  /** The snowflake of the user or bot that sent it. */
  readonly authorId: string;
  /** How the sender is shown. */
  readonly authorName: string;
  /** The text as typed, which may be empty. */
  readonly content: string;
  /** The files sent with it. */
  readonly attachments: readonly MessageAttachment[];
  /** Searchable text outside the content: embeds, forwarded text, mentioned names. */
  readonly extraText: string;
  /** Milliseconds since 1970. */
  readonly createdAt: number;
  /** When this version was made by an edit, in milliseconds since 1970; null for the original. */
  readonly editedAt: number | null;
  /** Written by the bot or addressed to it. */
  readonly botExchange: boolean;
}

/** One message by its id. */
export interface FindMessageInput {
  /** The message's snowflake, in decimal. */
  readonly id: string;
}

/** Messages by their ids. */
export interface FindMessagesInput {
  /** The snowflakes to look for; unknown ones are skipped. */
  readonly ids: readonly string[];
}

/** The latest messages of a channel. */
export interface FindRecentMessagesInput {
  /** The snowflake of the channel or thread to read. */
  readonly channelId: string;
  /** The most messages to return. */
  readonly limit: number;
}

/** One message with what was written around it. */
export interface FindMessagesAroundInput {
  /** The snowflake of the message in the middle. */
  readonly id: string;
  /** The most earlier messages of its channel to return. */
  readonly before: number;
  /** The most later messages of its channel to return. */
  readonly after: number;
}

/** The latest messages that fit all that is given, or the earliest. */
export interface ListMessagesInput {
  /** The snowflakes of the channels and threads to read. None: nothing is found. */
  readonly channelIds: readonly string[];
  /** Only messages of these people and bots; left out: of anybody. */
  readonly authorIds?: readonly string[];
  /** Only messages newer than this snowflake. */
  readonly afterId?: string;
  /** Only messages older than this snowflake. */
  readonly beforeId?: string;
  /** The snowflakes of messages to leave out. */
  readonly excludeIds?: readonly string[];
  /** Whether the earliest that fit are wanted, in place of the latest. */
  readonly earliest?: boolean;
  /** The most messages to return. */
  readonly limit: number;
}

/** Those who wrote in some channels. */
export interface FindMessageAuthorNamesInput {
  /** The snowflakes of the channels and threads. None: nobody is found. */
  readonly channelIds: readonly string[];
}

/** The first messages of someone. */
export interface FindMessageIdsOfAuthorInput {
  /** The snowflake of the user or bot who wrote them. */
  readonly authorId: string;
  /** The most messages to return. */
  readonly limit: number;
}

/** The messages of someone, to be counted. */
export interface CountMessagesOfAuthorInput {
  /** The snowflake of the user or bot who wrote them. */
  readonly authorId: string;
  /** The snowflake of the only server to count in; left out: every server. */
  readonly guildId?: string;
}

/** Messages to remove. */
export interface RemoveMessagesInput {
  /** The snowflakes of the messages; unknown ones are skipped. */
  readonly ids: readonly string[];
}

/** Channels whose messages are to be removed. */
export interface RemoveChannelMessagesInput {
  /** The snowflakes of the channels and threads. */
  readonly channelIds: readonly string[];
}
