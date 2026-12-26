import type { Database } from '../database';
import type { Prisma } from '../generated/prisma/client';
import { type CommandRegistration, getCommandRegistration, saveCommandRegistration } from '../models/commandRegistration';

/** What slash commands each server was last given. */
export class CommandRegistrationStore {
  /**
   * @param database The open database.
   */
  constructor(
    /** The open database. */
    private readonly database: Database,
  ) {}

  /**
   * @param guildId A server.
   * @returns What it was given, or undefined.
   */
  async ofGuild(guildId: string): Promise<CommandRegistration | undefined> {
    return this.database.run((db: Prisma.TransactionClient) => getCommandRegistration(db, { guildId }));
  }

  /**
   * @param registration What a server was given.
   * @returns Once it is stored.
   */
  async save(registration: CommandRegistration): Promise<void> {
    await this.database.run((db: Prisma.TransactionClient) => saveCommandRegistration(db, registration));
  }
}
