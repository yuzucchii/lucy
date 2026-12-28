/** A full-text search among the messages of some channels of a server. */
export interface SearchMessageIdsInput {
  /** In the query syntax of FTS5. */
  readonly match: string;
  /** The server to search. */
  readonly guildId: string;
  /** The channels whose messages may be returned. */
  readonly channelIds: readonly string[];
  /** Only messages of these people and bots; left out: of anybody. */
  readonly authorIds?: readonly string[];
  /** Only messages newer than this snowflake. */
  readonly afterId?: string;
  /** Only messages older than this snowflake. */
  readonly beforeId?: string;
  /** The most ids to return. */
  readonly limit: number;
}

/** What else has to fit a full-text search, besides its words and channels. */
export type MessageMatchFilter = Pick<SearchMessageIdsInput, 'authorIds' | 'afterId' | 'beforeId'>;

/** A full-text query whose matches are counted. */
export interface CountMessageMatchesInput {
  /** In the query syntax of FTS5. */
  readonly match: string;
  /** Counting stops at this number. */
  readonly cap: number;
}

/** One entry by its rowid. */
export interface FindMessageFtsInput {
  /** The id of the indexed message, in decimal. */
  readonly rowid: string;
}
