/** Something a server wrote down for the bot to know. */
export interface KnowledgeNote {
  /** Its number. */
  readonly id: number;
  /** The Discord snowflake of the server it belongs to. */
  readonly guildId: string;
  /** What it is found by. No two notes of a server have the same title, whatever its capitals. */
  readonly title: string;
  /** What it says. */
  readonly text: string;
  /** The snowflake of who wrote it last. */
  readonly authorId: string;
  /** When it was written last, in milliseconds since 1970. */
  readonly updatedAt: number;
}
