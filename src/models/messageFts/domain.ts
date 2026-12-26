import type { Message } from '../message/domain';

/** The message behind an index entry, loaded or not. */
export type MessageFtsMessageRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: Message | undefined };

/** A message as the full-text index knows it. Written by triggers on `messages` only. */
export interface MessageFts {
  /** The id of the message, in decimal. */
  readonly rowid: string;
  /** The words the message is found by, separated by spaces. */
  readonly searchText: string | null;
  /** The server and channel of the message, as indexed words. */
  readonly scope: string | null;
  /** The message the entry indexes, once loaded. */
  readonly message: MessageFtsMessageRelation;
}

/** An index entry whose message has been read. */
export interface MessageFtsWithMessage extends MessageFts {
  /** The message the entry indexes; undefined when it is not stored. */
  readonly message: { readonly loaded: true; readonly value: Message | undefined };
}
