/** One entry by the id of its message. */
export interface FindMessageFtsDocsizeInput {
  /** The message's id, in decimal. */
  readonly id: string;
}

/** The first entries, by ascending id. */
export interface ListMessageFtsDocsizesInput {
  /** The most entries to return. */
  readonly limit: number;
}
