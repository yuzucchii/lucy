/** Whom an entry is about: one person, or everyone who has a role. */
export const SUBJECT_KINDS = ['user', 'role'] as const;

/** One of {@link SUBJECT_KINDS}. */
export type SubjectKind = (typeof SUBJECT_KINDS)[number];

/** The levels an entry can have. The owner's is not one of them: the owner is never stored. */
export const ENTRY_LEVELS = ['blocked', 'member', 'admin'] as const;

/** One of {@link ENTRY_LEVELS}. */
export type EntryLevel = (typeof ENTRY_LEVELS)[number];

/** The levels that allow something. */
export const GRANTABLE_LEVELS = ['member', 'admin'] as const;

/** One of {@link GRANTABLE_LEVELS}. */
export type GrantableLevel = (typeof GRANTABLE_LEVELS)[number];

/** What can be allowed besides what a level allows. What only the owner may do is not among it. */
export const PERMISSIONS = ['chat', 'web', 'files', 'reminders', 'knowledge', 'status', 'agents'] as const;

/** One of {@link PERMISSIONS}. */
export type Permission = (typeof PERMISSIONS)[number];

/** What one person, or everyone with one role, may do with the bot. */
export interface AccessEntry {
  /** Whether it is about a person or a role. */
  readonly subjectKind: SubjectKind;
  /** The Discord snowflake of the person or the role. */
  readonly subjectId: string;
  /** The snowflake of the server the role belongs to; null for a person, whose entry holds in every server. */
  readonly guildId: string | null;
  /** What they may do before the two lists below. */
  readonly level: EntryLevel;
  /** Permissions added to those of the level. */
  readonly granted: readonly Permission[];
  /** Permissions taken from those of the level. */
  readonly withheld: readonly Permission[];
  /** The most questions they may ask in a day; null for no limit. */
  readonly dailyQuestions: number | null;
  /** When the entry ends, in milliseconds since 1970; null for one that holds for good. */
  readonly expiresAt: number | null;
  /** The snowflake of who made it; null when that is not known. */
  readonly addedBy: string | null;
  /** Milliseconds since 1970. */
  readonly addedAt: number;
}
