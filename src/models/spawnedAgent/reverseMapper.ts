import type { SpawnedAgent } from './domain';
import type { SpawnedAgentPrismaModel } from './prisma';

/**
 * Maps a started agent back to the row it is stored as.
 *
 * @param agent The agent.
 * @returns The row.
 */
export function toSpawnedAgentPrisma(agent: SpawnedAgent): SpawnedAgentPrismaModel {
  return { name: agent.name, started_at: BigInt(agent.startedAt) };
}
