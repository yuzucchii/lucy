import type { GrantableLevel } from './domain';

/** Someone to allow, or to allow anew. */
export interface SaveAllowedUserInput {
  /** The person's Discord snowflake. */
  readonly userId: string;
  /** What the person is granted. */
  readonly level: GrantableLevel;
  /** Milliseconds since 1970. */
  readonly addedAt: number;
}

/** Someone who is no longer to be allowed. */
export interface RemoveAllowedUserInput {
  /** The person's Discord snowflake. */
  readonly userId: string;
}
