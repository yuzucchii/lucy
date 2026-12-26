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
