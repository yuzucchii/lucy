import type { MessageFtsData } from '../messageFtsData/domain';

/** The page an index entry points to, loaded or not. Undefined: the entry names no page. */
export type MessageFtsIdxPageRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: MessageFtsData | undefined };

/** Where in a segment of `messages_fts` the terms from one term on are found. */
export interface MessageFtsIdx {
  /** The number of the index segment. */
  readonly segid: number;
  /** Bytes in the binary format of FTS5; empty for the first page of a segment. */
  readonly term: Uint8Array;
  /** The page number as FTS5 encodes it, with a flag in the lowest bit. */
  readonly pgno: number | null;
  /** The block of `messages_fts_data` that is the page, once loaded. */
  readonly page: MessageFtsIdxPageRelation;
}

/** An index entry whose page has been read. */
export interface MessageFtsIdxWithPage extends MessageFtsIdx {
  /** The block of `messages_fts_data` that is the page; undefined when there is none. */
  readonly page: { readonly loaded: true; readonly value: MessageFtsData | undefined };
}
