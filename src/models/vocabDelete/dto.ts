/** A variant to store, with the word it was made from. */
export interface VocabDeleteEntry {
  /** The word with one character left out. */
  readonly variant: string;
  /** The `vocab` id of that word. */
  readonly wordId: number;
}

/** Variants to add. Ones already stored are skipped. */
export interface AddVocabDeletesInput {
  /** The pairs to store; repeats are stored once. */
  readonly entries: readonly VocabDeleteEntry[];
}

/** Variants to look up, each result with its word. */
export interface FindVocabDeletesByVariantsInput {
  /** An entry matches when its variant is any of these. */
  readonly variants: readonly string[];
  /** The most entries to return. */
  readonly limit: number;
}

/** One variant of one word. */
export interface FindVocabDeleteInput {
  /** The shortened text, matched exactly. */
  readonly variant: string;
  /** The `vocab` id of the word it was made from. */
  readonly wordId: number;
}
