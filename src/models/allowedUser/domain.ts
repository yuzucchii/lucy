/** The levels that can be granted. The owner is not one of them: the owner is never stored. */
export const GRANTABLE_LEVELS = ['member', 'admin'] as const;

/** A level that can be granted. */
export type GrantableLevel = (typeof GRANTABLE_LEVELS)[number];

/** Someone besides the owner who may use the bot. */
export interface AllowedUser {
  /** The person's Discord snowflake. */
  readonly userId: string;
  /** What the person was granted. */
  readonly level: GrantableLevel;
  /** Milliseconds since 1970. */
  readonly addedAt: number;
}
