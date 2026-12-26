import type { VocabDelete } from '../vocabDelete/domain';
import type { VocabFts } from '../vocabFts/domain';
import type { VocabFtsDocsize } from '../vocabFtsDocsize/domain';

/** The deletion variants of a word, loaded or not. */
export type VocabDeletesRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: readonly VocabDelete[] };

/**
 * The entry of a word in the trigram index, loaded or not. `vocab_fts` is an external-content table: reading it
 * by rowid reads `vocab`, so every stored word has this entry, also one that was never indexed.
 */
export type VocabFtsRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: VocabFts | undefined };

/**
 * The size record of a word in the trigram index, loaded or not. FTS5 keeps one only for a word that was indexed,
 * so a loaded value of undefined means the trigram search cannot find the word.
 */
export type VocabDocsizeRelation =
  | { readonly loaded: false }
  | { readonly loaded: true; readonly value: VocabFtsDocsize | undefined };

/** A distinct word that occurs in stored messages. */
export interface Vocab {
  /** Also the rowid of the word in `vocab_fts`. */
  readonly id: number;
  /** The text as tokenized from messages; no two entries share it. */
  readonly word: string;
  /** The stored forms of the word with one character removed, for typo correction. */
  readonly deletes: VocabDeletesRelation;
  /** What the trigram index reads for this id. Present for unindexed words too, see {@link VocabFtsRelation}. */
  readonly fts: VocabFtsRelation;
  /** What FTS5 recorded when it indexed the word, see {@link VocabDocsizeRelation}. */
  readonly docsize: VocabDocsizeRelation;
}

/** A word whose deletion variants have been read. */
export interface VocabWithDeletes extends Vocab {
  /** The variants read, by ascending text. */
  readonly deletes: { readonly loaded: true; readonly value: readonly VocabDelete[] };
}

/** A word whose trigram index entry has been read. */
export interface VocabWithFts extends Vocab {
  /** The entry read through `vocab_fts`; it does not show whether the word was indexed. */
  readonly fts: { readonly loaded: true; readonly value: VocabFts | undefined };
}

/** A word whose size record has been read. */
export interface VocabWithDocsize extends Vocab {
  /** The record read; undefined when the word was never indexed. */
  readonly docsize: { readonly loaded: true; readonly value: VocabFtsDocsize | undefined };
}
