/** One block by its id. */
export interface FindMessageFtsDataInput {
  /** The rowid of the block in `messages_fts_data`. */
  readonly id: bigint;
}

/** The first blocks by id. */
export interface ListMessageFtsDatasInput {
  /** The most blocks to return. */
  readonly limit: number;
}
