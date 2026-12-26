/** A person who opts out of profiles. */
export interface RecordProfileOptOutInput {
  /** The person's Discord snowflake. */
  readonly userId: string;
  /** Milliseconds since 1970. */
  readonly optedOutAt: number;
}

/** One person who may have opted out. */
export interface FindProfileOptOutInput {
  /** The person's Discord snowflake. */
  readonly userId: string;
}
