/** A channel that was made for an agent, or found again. */
export interface SaveAgentChannelInput {
  /** The Discord channel. */
  readonly channelId: string;
  /** Its server. */
  readonly guildId: string;
  /** The agent's name, without the `@`. */
  readonly agentName: string;
  /** The last reply posted, empty or null as {@link AgentChannel.lastMessageId} has it. */
  readonly lastMessageId: string | null;
}

/** One agent's channel by the Discord channel. */
export interface FindAgentChannelInput {
  /** The Discord channel. */
  readonly channelId: string;
}

/** How far a channel's replies have been posted. */
export interface AdvanceAgentChannelInput {
  /** The Discord channel. */
  readonly channelId: string;
  /** The Malachite id of the last reply posted, or empty for none. */
  readonly lastMessageId: string;
}
