import type { Database } from '../database';
import type { Prisma } from '../generated/prisma/client';
import {
  getLatestSpawnedAgents,
  isSpawnedAgent,
  recordSpawnedAgent,
  type SpawnedAgent,
  SpawnedAgentValidationError,
} from '../models/spawnedAgent';

/** The names of the agents the bot started, so that it only ever reports on those. */
export class SpawnLog {
  /**
   * @param database The open database.
   */
  constructor(
    /** The open database. */
    private readonly database: Database,
  ) {}

  /**
   * Records a started agent.
   *
   * @param name The agent's name.
   * @param startedAt When it was started, in milliseconds since 1970.
   * @returns Once it is stored.
   */
  async add(name: string, startedAt: number): Promise<void> {
    await this.database.run((db: Prisma.TransactionClient) => recordSpawnedAgent(db, { name, startedAt }));
  }

  /**
   * Says whether the bot started an agent.
   *
   * @param name The name, which may be anything a user typed.
   * @returns Whether it did.
   */
  async has(name: string): Promise<boolean> {
    try {
      return await this.database.run((db: Prisma.TransactionClient) => isSpawnedAgent(db, { name }));
    } catch (error) {
      // Something that cannot be an agent's name is not the name of an agent the bot started.
      if (error instanceof SpawnedAgentValidationError) return false;
      throw error;
    }
  }

  /**
   * Lists the latest agents.
   *
   * @param limit The most names to return.
   * @returns The names, newest first.
   */
  async latest(limit: number): Promise<string[]> {
    const agents = await this.database.run((db: Prisma.TransactionClient) => getLatestSpawnedAgents(db, { limit }));
    return agents.map((agent: SpawnedAgent): string => agent.name);
  }
}
