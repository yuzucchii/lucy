/** How often a reminder comes. */
export const REPEATS = ['none', 'daily', 'weekdays', 'weekly', 'monthly'] as const;

/** One of {@link REPEATS}. */
export type Repeat = (typeof REPEATS)[number];

/** Something the bot is to remind a person of. */
export interface Reminder {
  /** Its number, which no other reminder ever has, also not after this one is removed. */
  readonly id: number;
  /** The Discord snowflake of the person to remind. */
  readonly userId: string;
  /** The snowflake of the server it was made in. */
  readonly guildId: string;
  /** The snowflake of the channel it was made in. */
  readonly channelId: string;
  /** The snowflake of the message it is about; null when it is about none. */
  readonly messageId: string | null;
  /** What to remind them of. */
  readonly text: string;
  /** When it comes next, in milliseconds since 1970. */
  readonly dueAt: number;
  /** When it came or comes for the first time. Repeats are counted from it, so that their time never drifts. */
  readonly firstDueAt: number;
  /** How often it comes. */
  readonly repeat: Repeat;
  /** The IANA time zone its days and times are meant in, such as Europe/Berlin. */
  readonly timeZone: string;
  /** Whether only the person is to see it. */
  readonly private: boolean;
  /** Milliseconds since 1970. */
  readonly createdAt: number;
}
