import type { Database } from '../database';
import type { Prisma } from '../generated/prisma/client';
import {
  getGuildLucyChannel,
  getLucyChannel,
  getLucyChannels,
  type LucyChannel,
  removeLucyChannel,
  saveLucyChannel,
} from '../models/lucyChannel';

/** Which channel `/init` made in which server. */
export class LucyChannelStore {
  /**
   * @param database The open database.
   */
  constructor(
    /** The open database. */
    private readonly database: Database,
  ) {}

  /**
   * @returns Every server's channel.
   */
  async all(): Promise<LucyChannel[]> {
    return this.database.run(getLucyChannels);
  }

  /**
   * @param channelId A Discord channel.
   * @returns The server's channel it is, or undefined.
   */
  async find(channelId: string): Promise<LucyChannel | undefined> {
    return this.database.run((db: Prisma.TransactionClient) => getLucyChannel(db, { channelId }));
  }

  /**
   * @param guildId A server.
   * @returns The channel made there, or undefined.
   */
  async ofGuild(guildId: string): Promise<LucyChannel | undefined> {
    return this.database.run((db: Prisma.TransactionClient) => getGuildLucyChannel(db, { guildId }));
  }

  /**
   * @param channel A server's channel.
   * @returns Once it is stored.
   */
  async save(channel: LucyChannel): Promise<void> {
    await this.database.run((db: Prisma.TransactionClient) => saveLucyChannel(db, channel));
  }

  /**
   * @param channelId The channel.
   * @returns Once it is no longer a server's.
   */
  async remove(channelId: string): Promise<void> {
    await this.database.run((db: Prisma.TransactionClient) => removeLucyChannel(db, { channelId }));
  }
}
