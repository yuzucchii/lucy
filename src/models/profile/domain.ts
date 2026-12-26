/** A person who has a profile file. What the profile says is in the file alone. */
export interface Profile {
  /** The person's Discord snowflake. */
  readonly userId: string;
  /** When the profile was last written, in milliseconds since 1970. */
  readonly updatedAt: number;
  /** How many details the profile holds. */
  readonly detailCount: number;
}
