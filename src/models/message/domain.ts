import type { Channel } from '../channel/domain';
import type { DeletedMessage } from '../deletedMessage/domain';
import type { MessageFts } from '../messageFts/domain';
import type { MessageFtsDocsize } from '../messageFtsDocsize/domain';

/** A file sent with a message. */
export interface MessageAttachment {
  /** The file name the sender gave it, which is searchable. */
  readonly name: string;
  /** Where Discord serves the file. */
  readonly url: string;
}

/** The channel of a message, loaded or not. A loaded channel is undefined when none is recorded. */
export type MessageChannelRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: Channel | undefined };

/** The full-text index entry of a message, loaded or not. */
export type MessageFtsRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: MessageFts | undefined };

/** The size FTS5 recorded for a message, loaded or not. A loaded size is undefined when the message is not indexed. */
export type MessageDocsizeRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: MessageFtsDocsize | undefined };

/** The record that a message was deleted, loaded or not. Normally undefined for a stored message. */
export type MessageDeletionRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: DeletedMessage | undefined };

/** A name under which someone wrote stored messages. Whoever changed their name has several. */
export interface MessageAuthorName {
  /** The snowflake of the user or bot. */
  readonly authorId: string;
  /** How they were shown. */
  readonly authorName: string;
  /** The snowflake of the latest message they wrote under it. */
  readonly latestId: string;
}

/** A stored Discord message. */
export interface Message {
  /** The Discord snowflake, in decimal: it does not fit a JavaScript number. */
  readonly id: string;
  /** The snowflake of the server the message was sent in. */
  readonly guildId: string;
  /** The snowflake of the channel or thread the message was sent in. */
  readonly channelId: string;
  /** The snowflake of the user or bot that sent it. */
  readonly authorId: string;
  /** How the sender was shown when the message was read. */
  readonly authorName: string;
  /** The text as typed, in Discord's markdown. Empty when the message holds only files or embeds. */
  readonly content: string;
  /** The files sent with it. */
  readonly attachments: readonly MessageAttachment[];
  /** Searchable text outside the content: embeds, forwarded text, mentioned names. */
  readonly extraText: string;
  /** The words of the message as they are indexed, separated by spaces. */
  readonly searchText: string;
  /** Milliseconds since 1970. */
  readonly createdAt: number;
  /** When it was last edited, in milliseconds since 1970; null when it never was. */
  readonly editedAt: number | null;
  /** Written by the bot or addressed to it. Such messages rank lower in search. */
  readonly botExchange: boolean;
  /** The channel it was sent in, once loaded. */
  readonly channel: MessageChannelRelation;
  /** Its entry in the full-text index, once loaded. */
  readonly fts: MessageFtsRelation;
  /** What FTS5 recorded about its size, once loaded. */
  readonly docsize: MessageDocsizeRelation;
  /** The record of its deletion, once loaded. */
  readonly deletion: MessageDeletionRelation;
}

/** A message whose channel has been read. */
export interface MessageWithChannel extends Message {
  /** The channel it was sent in; undefined when none is recorded. */
  readonly channel: { readonly loaded: true; readonly value: Channel | undefined };
}

/** A message whose full-text index entry has been read. */
export interface MessageWithFts extends Message {
  /** Its entry in the full-text index; undefined when there is none. */
  readonly fts: { readonly loaded: true; readonly value: MessageFts | undefined };
}

/** A message whose recorded size has been read. */
export interface MessageWithDocsize extends Message {
  /** What FTS5 recorded about its size; undefined when the message is not indexed. */
  readonly docsize: { readonly loaded: true; readonly value: MessageFtsDocsize | undefined };
}

/** A message whose deletion record has been looked for. */
export interface MessageWithDeletion extends Message {
  /** The record of its deletion; undefined when it was not deleted. */
  readonly deletion: { readonly loaded: true; readonly value: DeletedMessage | undefined };
}
