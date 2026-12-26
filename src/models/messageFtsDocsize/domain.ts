import type { Message } from '../message/domain';

/** The indexed message an entry measures, loaded or not. */
export type MessageFtsDocsizeMessageRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: Message | undefined };

/** What FTS5 records about the size of one indexed message. Written by FTS5 only. */
export interface MessageFtsDocsize {
  /** The id of the message, in decimal. */
  readonly id: string;
  /** The token counts, in FTS5's own encoding. */
  readonly sz: Uint8Array | null;
  /** The message that was measured, once loaded. */
  readonly message: MessageFtsDocsizeMessageRelation;
}

/** An entry whose message has been read. */
export interface MessageFtsDocsizeWithMessage extends MessageFtsDocsize {
  /** The message that was measured; undefined when it is not stored. */
  readonly message: { readonly loaded: true; readonly value: Message | undefined };
}
