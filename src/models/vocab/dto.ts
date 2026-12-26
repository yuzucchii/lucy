/** New words to add to the vocabulary. Words already in it are skipped. */
export interface LearnVocabInput {
  /** The candidates to store; repeats are stored once. */
  readonly words: readonly string[];
}

/** Words to look up exactly. */
export interface FindVocabByWordsInput {
  /** The texts that must match a stored word character for character. */
  readonly words: readonly string[];
}

/** Words starting with a prefix, shortest first. */
export interface FindVocabByPrefixInput {
  /** What every returned word begins with. */
  readonly prefix: string;
  /** The most words to return. */
  readonly limit: number;
}

/** One word by its id. */
export interface FindVocabInput {
  /** The primary key in `vocab`. */
  readonly id: number;
}
