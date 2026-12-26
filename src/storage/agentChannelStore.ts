import type { Database } from '../database';
import type { Prisma } from '../generated/prisma/client';
import {
  advanceAgentChannel,
  type AgentChannel,
  getAgentChannel,
  getAgentChannels,
  removeAgentChannel,
  saveAgentChannel,
} from '../models/agentChannel';

/** Which Discord channel is for which agent, and how far each has been answered. */
export class AgentChannelStore {
  /**
   * @param database The open database.
   */
  constructor(
    /** The open database. */
    private readonly database: Database,
  ) {}

  /**
   * @returns Every agent's channel.
   */
  async all(): Promise<AgentChannel[]> {
    return this.database.run(getAgentChannels);
  }

  /**
   * @param channelId A Discord channel.
   * @returns The agent's channel it is, or undefined.
   */
  async find(channelId: string): Promise<AgentChannel | undefined> {
    return this.database.run((db: Prisma.TransactionClient) => getAgentChannel(db, { channelId }));
  }

  /**
   * @param channel An agent's channel, new or changed.
   * @returns Once it is stored.
   */
  async save(channel: AgentChannel): Promise<void> {
    await this.database.run((db: Prisma.TransactionClient) => saveAgentChannel(db, channel));
  }

  /**
   * @param channelId The channel.
   * @param lastMessageId The last reply posted there, or empty for none.
   * @returns Once it is stored.
   */
  async advance(channelId: string, lastMessageId: string): Promise<void> {
    await this.database.run((db: Prisma.TransactionClient) => advanceAgentChannel(db, { channelId, lastMessageId }));
  }

  /**
   * @param channelId The channel.
   * @returns Once it is no longer an agent's.
   */
  async remove(channelId: string): Promise<void> {
    await this.database.run((db: Prisma.TransactionClient) => removeAgentChannel(db, { channelId }));
  }
}
