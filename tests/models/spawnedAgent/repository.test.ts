import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { SpawnedAgent } from '../../../src/models/spawnedAgent/domain';
import { toSpawnedAgent } from '../../../src/models/spawnedAgent/mapper';
import {
  countSpawnedAgents,
  findLatestSpawnedAgents,
  findSpawnedAgentByName,
  upsertSpawnedAgent,
} from '../../../src/models/spawnedAgent/repository';
import { toSpawnedAgentPrisma } from '../../../src/models/spawnedAgent/reverseMapper';
import { makeSpawnedAgent } from '../../factories/spawnedAgent';

const BUILDER = makeSpawnedAgent();
const TESTER = makeSpawnedAgent({ name: 'tester' });
const OLD = makeSpawnedAgent({ name: 'old', startedAt: 1 });
const ROW = { name: 'builder', started_at: 1_767_225_600_000n };

describe('spawnedAgent repository', () => {
  let database: Database;

  const latest = async (limit: number): Promise<string[]> =>
    (await database.run((db: Prisma.TransactionClient) => findLatestSpawnedAgents(db, limit))).map(
      (agent: SpawnedAgent) => agent.name,
    );

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      for (const agent of [BUILDER, TESTER, OLD]) await upsertSpawnedAgent(db, agent);
    });
  });
  afterEach(() => database.close());

  test('toSpawnedAgent reads a row', () => {
    expect(toSpawnedAgent(ROW)).toEqual(BUILDER);
  });

  test('toSpawnedAgentPrisma gives the row', () => {
    expect(toSpawnedAgentPrisma(BUILDER)).toEqual(ROW);
  });

  test('upsertSpawnedAgent records a name once, as the latest of its time', async () => {
    expect(await latest(10)).toEqual(['tester', 'builder', 'old']);
    await database.run((db: Prisma.TransactionClient) => upsertSpawnedAgent(db, BUILDER));
    expect(await latest(10)).toEqual(['builder', 'tester', 'old']);
    expect(await database.run(countSpawnedAgents)).toBe(3);
  });

  test('findSpawnedAgentByName reads an agent, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findSpawnedAgentByName(db, 'builder'))).toEqual(
      BUILDER,
    );
    expect(await database.run((db: Prisma.TransactionClient) => findSpawnedAgentByName(db, 'nobody'))).toBeUndefined();
  });

  test('findLatestSpawnedAgents returns the newest first, up to the limit', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findLatestSpawnedAgents(db, 2))).toEqual([
      TESTER,
      BUILDER,
    ]);
  });

  test('countSpawnedAgents counts the agents', async () => {
    expect(await database.run(countSpawnedAgents)).toBe(3);
  });
});
