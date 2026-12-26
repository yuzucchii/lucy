/** One entry by the id of its word. */
export interface FindVocabFtsDocsizeInput {
  /** The `vocab` id of the measured word. */
  readonly id: number;
}

/** The first entries, by ascending id. */
export interface ListVocabFtsDocsizesInput {
  /** The most entries to return. */
  readonly limit: number;
}
