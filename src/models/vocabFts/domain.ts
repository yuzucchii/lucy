import type { Vocab } from '../vocab/domain';

/** The vocabulary word behind an index entry, loaded or not. */
export type VocabFtsVocabRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: Vocab | undefined };

/** A word as the trigram index knows it. */
export interface VocabFts {
  /** The id of the word in `vocab`. */
  readonly rowid: number;
  /** The text FTS5 reads from `vocab` for that id and splits into trigrams. */
  readonly word: string;
  /** The row of `vocab` the entry is read from. */
  readonly vocab: VocabFtsVocabRelation;
}

/** An index entry whose vocabulary word has been read. */
export interface VocabFtsWithVocab extends VocabFts {
  /** The word read; undefined when no row of `vocab` has the rowid. */
  readonly vocab: { readonly loaded: true; readonly value: Vocab | undefined };
}
