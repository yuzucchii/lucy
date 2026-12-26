import type { MessageFtsIdx } from '../messageFtsIdx/domain';

/** The index entry that points to a block, loaded or not. Undefined: the block is not a page with an entry. */
export type MessageFtsDataIndexEntryRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: MessageFtsIdx | undefined };

/** A block of the index structure of `messages_fts`. */
export interface MessageFtsData {
  /** FTS5 packs a segment and a page number into it, so it exceeds 32 bits. */
  readonly id: bigint;
  /** In the binary format of FTS5. */
  readonly block: Uint8Array | null;
  /** The entry of `messages_fts_idx` for this page, once loaded. */
  readonly indexEntry: MessageFtsDataIndexEntryRelation;
}

/** A block whose index entry has been looked for. */
export interface MessageFtsDataWithIndexEntry extends MessageFtsData {
  /**
   * The entry of `messages_fts_idx` for this page. Undefined for the averages and structure blocks, for doclist
   * index pages and for pages on which no term starts.
   */
  readonly indexEntry: { readonly loaded: true; readonly value: MessageFtsIdx | undefined };
}
