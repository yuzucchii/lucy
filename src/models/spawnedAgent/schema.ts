import { z } from 'zod';

const name = z
  .string()
  .max(100)
  .regex(/^[a-z0-9_-]+$/i);
const time = z.number().int();
const limit = z.number().int().positive();

/** A row of `spawned_agents` returned by raw SQL. */
export const spawnedAgentRowSchema = z.strictObject({ name: z.string(), started_at: time });

/** Validates {@link RecordSpawnedAgentInput}. */
export const recordSpawnedAgentInputSchema = z.strictObject({ name, startedAt: time });

/** Validates {@link FindSpawnedAgentInput}. */
export const findSpawnedAgentInputSchema = z.strictObject({ name });

/** Validates {@link FindLatestSpawnedAgentsInput}. */
export const findLatestSpawnedAgentsInputSchema = z.strictObject({ limit });
