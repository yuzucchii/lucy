/** One entry by its segment and term. */
export interface FindVocabFtsIdxInput {
  /** The segment the entry belongs to. */
  readonly segid: number;
  /** The stored key bytes, matched byte for byte. */
  readonly term: Uint8Array;
}

/** The first entries by segment and term. */
export interface ListVocabFtsIdxsInput {
  /** The most entries to return. */
  readonly limit: number;
}
