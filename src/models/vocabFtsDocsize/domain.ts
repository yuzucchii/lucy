import type { Vocab } from '../vocab/domain';

/** The indexed word an entry measures, loaded or not. */
export type VocabFtsDocsizeVocabRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: Vocab | undefined };

/** What FTS5 records about the size of one indexed word. Written by FTS5 only. */
export interface VocabFtsDocsize {
  /** The id of the word in `vocab`. */
  readonly id: number;
  /** The token counts, in FTS5's own encoding. */
  readonly sz: Uint8Array | null;
  /** The row of `vocab` that was measured. */
  readonly vocab: VocabFtsDocsizeVocabRelation;
}

/** An entry whose word has been read. */
export interface VocabFtsDocsizeWithVocab extends VocabFtsDocsize {
  /** The word read; undefined when it is no longer stored. */
  readonly vocab: { readonly loaded: true; readonly value: Vocab | undefined };
}
