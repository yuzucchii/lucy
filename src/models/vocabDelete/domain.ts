import type { Vocab } from '../vocab/domain';

/** The word a variant was made from, loaded or not. */
export type VocabDeleteWordRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: Vocab | undefined };

/** A word with one character removed, kept so that a typo finds the word. */
export interface VocabDelete {
  /** The shortened text a misspelled query is compared with. */
  readonly variant: string;
  /** The `vocab` id of the word the variant comes from. */
  readonly wordId: number;
  /** The row of `vocab` behind {@link VocabDelete.wordId}. */
  readonly word: VocabDeleteWordRelation;
}

/** A variant whose word has been read. */
export interface VocabDeleteWithWord extends VocabDelete {
  /** The word read; undefined when it is no longer stored. */
  readonly word: { readonly loaded: true; readonly value: Vocab | undefined };
}
