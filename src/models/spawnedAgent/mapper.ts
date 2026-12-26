import type { SpawnedAgent } from './domain';
import type { SpawnedAgentPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type.
 *
 * @param row The row.
 * @returns The agent.
 */
export function toSpawnedAgent(row: SpawnedAgentPrismaModel): SpawnedAgent {
  return { name: row.name, startedAt: Number(row.started_at) };
}
