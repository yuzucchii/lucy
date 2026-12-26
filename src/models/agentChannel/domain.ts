/** The Discord channel of one Malachite agent the bot started. */
export interface AgentChannel {
  /** The Discord channel. */
  readonly channelId: string;
  /** Its server. */
  readonly guildId: string;
  /** The agent's name, without the `@`. */
  readonly agentName: string;
  /**
   * The Malachite id of the last reply posted in the channel: empty when there was none to post yet, null while the
   * agent's room has not been read.
   */
  readonly lastMessageId: string | null;
}
