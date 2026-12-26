/** One block by its id. */
export interface FindVocabFtsDataInput {
  /** The rowid in `vocab_fts_data`. */
  readonly id: bigint;
}

/** The first blocks by id. */
export interface ListVocabFtsDatasInput {
  /** The most blocks to return. */
  readonly limit: number;
}
