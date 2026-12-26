/** One entry by its segment and term. */
export interface FindMessageFtsIdxInput {
  /** The number of the index segment, from 1. */
  readonly segid: number;
  /** The entry's term, byte for byte; empty for the first page. */
  readonly term: Uint8Array;
}

/** The first entries by segment and term. */
export interface ListMessageFtsIdxsInput {
  /** The most entries to return. */
  readonly limit: number;
}
