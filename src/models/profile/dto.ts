/** A profile that was just written. */
export interface SaveProfileInput {
  /** The person's Discord snowflake. */
  readonly userId: string;
  /** When the profile was written, in milliseconds since 1970. */
  readonly updatedAt: number;
  /** How many details the profile holds. */
  readonly detailCount: number;
}

/** A profile that no longer exists. */
export interface RemoveProfileInput {
  /** The person's Discord snowflake. */
  readonly userId: string;
}
