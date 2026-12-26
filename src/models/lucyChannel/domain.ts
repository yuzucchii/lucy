/** The channel `/init` made in a server: there the bot answers without a mention. */
export interface LucyChannel {
  /** The server. */
  readonly guildId: string;
  /** The Discord channel. */
  readonly channelId: string;
}
