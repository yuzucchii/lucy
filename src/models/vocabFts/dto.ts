/** A vocabulary word to index. Only these two fields are accepted. */
export interface VocabFtsWord {
  /** Its id in `vocab`, which becomes the rowid in the index. */
  readonly id: number;
  /** The text to split into trigrams, exactly as `vocab` stores it. */
  readonly word: string;
}

/** Words that were just added to the vocabulary. A word must be indexed only once. */
export interface IndexVocabWordsInput {
  /** The new words, none of them in the index yet. */
  readonly words: readonly VocabFtsWord[];
}

/** A full-text query over the trigrams of the words. */
export interface SearchVocabFtsInput {
  /** In the query syntax of FTS5. */
  readonly match: string;
  /** The most words to return. */
  readonly limit: number;
}

/** One entry by its rowid. */
export interface FindVocabFtsInput {
  /** The `vocab` id of the word. */
  readonly rowid: number;
}
