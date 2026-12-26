import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { SpawnedAgent } from './domain';
import type { FindLatestSpawnedAgentsInput, FindSpawnedAgentInput, RecordSpawnedAgentInput } from './dto';
import { SpawnedAgentNotFoundError, SpawnedAgentValidationError } from './errors';
import {
  countSpawnedAgents,
  findLatestSpawnedAgents,
  findSpawnedAgentByName,
  upsertSpawnedAgent,
} from './repository';
import {
  findLatestSpawnedAgentsInputSchema,
  findSpawnedAgentInputSchema,
  recordSpawnedAgentInputSchema,
} from './schema';

/** Returns the input as Zod accepts it, or throws {@link SpawnedAgentValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new SpawnedAgentValidationError(parsed.error);
  return parsed.data;
}

/**
 * Records an agent the bot started.
 *
 * @param db The connection.
 * @param input The agent's name and when it was started.
 * @returns The recorded agent.
 */
export async function recordSpawnedAgent(
  db: Prisma.TransactionClient,
  input: RecordSpawnedAgentInput,
): Promise<SpawnedAgent> {
  const agent = validate(recordSpawnedAgentInputSchema, input);
  await upsertSpawnedAgent(db, agent);
  return agent;
}

/**
 * Says whether the bot started an agent of a name.
 *
 * @param db The connection.
 * @param input The name.
 * @returns Whether it did.
 */
export async function isSpawnedAgent(db: Prisma.TransactionClient, input: FindSpawnedAgentInput): Promise<boolean> {
  const { name } = validate(findSpawnedAgentInputSchema, input);
  return (await findSpawnedAgentByName(db, name)) !== undefined;
}

/**
 * Lists the agents started last.
 *
 * @param db The connection.
 * @param input The most agents to return.
 * @returns The agents, newest first.
 */
export async function getLatestSpawnedAgents(
  db: Prisma.TransactionClient,
  input: FindLatestSpawnedAgentsInput,
): Promise<SpawnedAgent[]> {
  const { limit } = validate(findLatestSpawnedAgentsInputSchema, input);
  return findLatestSpawnedAgents(db, limit);
}

/**
 * Reads one started agent that must exist.
 *
 * @param db The connection.
 * @param input The name.
 * @returns The agent.
 */
export async function requireSpawnedAgent(
  db: Prisma.TransactionClient,
  input: FindSpawnedAgentInput,
): Promise<SpawnedAgent> {
  const { name } = validate(findSpawnedAgentInputSchema, input);
  const agent = await findSpawnedAgentByName(db, name);
  if (!agent) throw new SpawnedAgentNotFoundError(name);
  return agent;
}

/**
 * Says how many agents the bot started.
 *
 * @param db The connection.
 * @returns The number of agents.
 */
export async function getSpawnedAgentCount(db: Prisma.TransactionClient): Promise<number> {
  return countSpawnedAgents(db);
}
