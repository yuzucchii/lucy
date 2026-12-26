/** A person who had their profile deleted: none is made of them again. */
export interface ProfileOptOut {
  /** The person's Discord snowflake. */
  readonly userId: string;
  /** When they first opted out, in milliseconds since 1970. */
  readonly optedOutAt: number;
}
