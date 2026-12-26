import type { VocabFtsData } from '../vocabFtsData/domain';

/**
 * The leaf page an entry points at, loaded or not. A loaded value is undefined for an entry without a page number,
 * and for one whose page FTS5 has already removed: a merge done in steps drops the pages it has copied from a
 * segment, but keeps their entries until the segment is used up.
 */
export type VocabFtsIdxPageRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: VocabFtsData | undefined };

/** Where in a segment of `vocab_fts` the terms from one term on are found. */
export interface VocabFtsIdx {
  /** The segment of the index; one batch of writes or one merge makes one. */
  readonly segid: number;
  /** Bytes in the binary format of FTS5; empty for the first page of a segment. */
  readonly term: Uint8Array;
  /** The page number as FTS5 encodes it, with a flag in the lowest bit. */
  readonly pgno: number | null;
  /** The block of `vocab_fts_data` holding that page, see {@link VocabFtsIdxPageRelation}. */
  readonly page: VocabFtsIdxPageRelation;
}

/** An entry whose leaf page has been read. */
export interface VocabFtsIdxWithPage extends VocabFtsIdx {
  /** The page read; undefined when there is none to read. */
  readonly page: { readonly loaded: true; readonly value: VocabFtsData | undefined };
}
