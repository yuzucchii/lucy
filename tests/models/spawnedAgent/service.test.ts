import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { SpawnedAgentNotFoundError, SpawnedAgentValidationError } from '../../../src/models/spawnedAgent/errors';
import {
  getLatestSpawnedAgents,
  getSpawnedAgentCount,
  isSpawnedAgent,
  recordSpawnedAgent,
  requireSpawnedAgent,
} from '../../../src/models/spawnedAgent/service';
import { makeSpawnedAgent } from '../../factories/spawnedAgent';

const BUILDER = makeSpawnedAgent();

describe('spawnedAgent service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => recordSpawnedAgent(db, BUILDER));
  });
  afterEach(() => database.close());

  test('recordSpawnedAgent records an agent and refuses a bad name', async () => {
    const agent = makeSpawnedAgent({ name: 'Test_er-2' });
    expect(await database.run((db: Prisma.TransactionClient) => recordSpawnedAgent(db, agent))).toEqual(agent);
    for (const name of ['', 'two words', '@builder', 'a'.repeat(101)]) {
      await expect(
        database.run((db: Prisma.TransactionClient) => recordSpawnedAgent(db, { name, startedAt: 1 })),
      ).rejects.toThrow(SpawnedAgentValidationError);
    }
    expect(await database.run(getSpawnedAgentCount)).toBe(2);
  });

  test('isSpawnedAgent says whether the bot started it', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => isSpawnedAgent(db, { name: 'builder' }))).toBe(true);
    expect(await database.run((db: Prisma.TransactionClient) => isSpawnedAgent(db, { name: 'nobody' }))).toBe(false);
    await expect(database.run((db: Prisma.TransactionClient) => isSpawnedAgent(db, { name: '' }))).rejects.toThrow(
      SpawnedAgentValidationError,
    );
  });

  test('getLatestSpawnedAgents validates the limit', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => getLatestSpawnedAgents(db, { limit: 5 }))).toEqual([
      BUILDER,
    ]);
    await expect(
      database.run((db: Prisma.TransactionClient) => getLatestSpawnedAgents(db, { limit: 0 })),
    ).rejects.toThrow(SpawnedAgentValidationError);
  });

  test('requireSpawnedAgent fails for an unknown name', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => requireSpawnedAgent(db, { name: 'builder' }))).toEqual(
      BUILDER,
    );
    await expect(
      database.run((db: Prisma.TransactionClient) => requireSpawnedAgent(db, { name: 'nobody' })),
    ).rejects.toThrow(SpawnedAgentNotFoundError);
    await expect(
      database.run((db: Prisma.TransactionClient) => requireSpawnedAgent(db, { name: 'no body' })),
    ).rejects.toThrow(SpawnedAgentValidationError);
  });

  test('getSpawnedAgentCount counts the agents', async () => {
    expect(await database.run(getSpawnedAgentCount)).toBe(1);
  });
});
