/** The slash commands a server was last given. */
export interface CommandRegistration {
  /** The server. */
  readonly guildId: string;
  /** The SHA-256 of the application and the commands that were uploaded, in hex. */
  readonly digest: string;
  /** When the bot had joined the server, in milliseconds since 1970. A later join has none of the commands. */
  readonly joinedAt: number;
}
