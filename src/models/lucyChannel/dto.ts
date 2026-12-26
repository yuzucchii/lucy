/** A channel that was made for a server. */
export interface SaveLucyChannelInput {
  /** The server. */
  readonly guildId: string;
  /** The Discord channel. */
  readonly channelId: string;
}

/** A server's channel by the server. */
export interface FindGuildLucyChannelInput {
  /** The server. */
  readonly guildId: string;
}

/** A server's channel by the Discord channel. */
export interface FindLucyChannelInput {
  /** The Discord channel. */
  readonly channelId: string;
}
