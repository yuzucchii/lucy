/** Commands a server was given. */
export interface SaveCommandRegistrationInput {
  /** The server. */
  readonly guildId: string;
  /** The SHA-256 of what was uploaded, in hex. */
  readonly digest: string;
  /** When the bot had joined the server, in milliseconds since 1970. */
  readonly joinedAt: number;
}

/** A server's registration. */
export interface FindCommandRegistrationInput {
  /** The server. */
  readonly guildId: string;
}
