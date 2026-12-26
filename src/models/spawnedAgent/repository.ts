import type { Prisma } from '../../generated/prisma/client';
import type { SpawnedAgent } from './domain';
import { SpawnedAgentDataError } from './errors';
import { toSpawnedAgent } from './mapper';
import { toSpawnedAgentPrisma } from './reverseMapper';
import { spawnedAgentRowSchema } from './schema';

/** Validates one raw row and maps it. */
function fromRow(row: unknown): SpawnedAgent {
  const parsed = spawnedAgentRowSchema.safeParse(row);
  if (!parsed.success) throw new SpawnedAgentDataError(parsed.error);
  return toSpawnedAgent({ name: parsed.data.name, started_at: BigInt(parsed.data.started_at) });
}

/**
 * Records a started agent. A name recorded before is recorded anew, as the latest of those started at that time.
 *
 * @param db The connection.
 * @param agent The agent.
 * @returns Once it is written.
 */
export async function upsertSpawnedAgent(db: Prisma.TransactionClient, agent: SpawnedAgent): Promise<void> {
  const row = toSpawnedAgentPrisma(agent);
  // Replacing gives the row a new rowid, which orders agents started at the same time. An upsert would keep it.
  await db.$executeRaw`
    INSERT OR REPLACE INTO spawned_agents (name, started_at) VALUES (${row.name}, ${row.started_at})`;
}

/**
 * Reads one started agent.
 *
 * @param db The connection.
 * @param name The agent's name.
 * @returns The agent, or undefined.
 */
export async function findSpawnedAgentByName(
  db: Prisma.TransactionClient,
  name: string,
): Promise<SpawnedAgent | undefined> {
  const row = await db.spawned_agents.findUnique({ where: { name } });
  return row ? toSpawnedAgent(row) : undefined;
}

/**
 * Reads the agents started last.
 *
 * @param db The connection.
 * @param limit The most agents to read.
 * @returns The agents, newest first.
 */
export async function findLatestSpawnedAgents(
  db: Prisma.TransactionClient,
  limit: number,
): Promise<SpawnedAgent[]> {
  // Prisma cannot order by rowid.
  const rows: unknown[] = await db.$queryRaw`
    SELECT name, started_at FROM spawned_agents ORDER BY started_at DESC, rowid DESC LIMIT ${limit}`;
  return rows.map(fromRow);
}

/**
 * Counts the started agents.
 *
 * @param db The connection.
 * @returns The number of agents.
 */
export async function countSpawnedAgents(db: Prisma.TransactionClient): Promise<number> {
  return db.spawned_agents.count();
}
