/** What a person set for themselves. */
export interface PersonSetting {
  /** The person's Discord snowflake. */
  readonly userId: string;
  /** The IANA time zone they mean times in, such as Europe/Berlin. */
  readonly timeZone: string;
}
