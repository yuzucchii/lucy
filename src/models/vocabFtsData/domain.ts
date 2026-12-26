import type { VocabFtsIdx } from '../vocabFtsIdx/domain';

/**
 * The term index entry that points at a block, loaded or not. Only a segment leaf page on which a term starts has
 * one: the averages and structure blocks, doclist-index pages and pages that only continue a term have none.
 */
export type VocabFtsDataIndexEntryRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: VocabFtsIdx | undefined };

/** A block of the index structure of `vocab_fts`. */
export interface VocabFtsData {
  /** FTS5 packs a segment and a page number into it, so it exceeds 32 bits. */
  readonly id: bigint;
  /** In the binary format of FTS5. */
  readonly block: Uint8Array | null;
  /** How `vocab_fts_idx` leads to this block, see {@link VocabFtsDataIndexEntryRelation}. */
  readonly indexEntry: VocabFtsDataIndexEntryRelation;
}

/** A block whose term index entry has been read. */
export interface VocabFtsDataWithIndexEntry extends VocabFtsData {
  /** The entry read; undefined for a block the term index does not point at. */
  readonly indexEntry: { readonly loaded: true; readonly value: VocabFtsIdx | undefined };
}
