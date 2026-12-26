import type { SpawnedAgent } from '../../src/models/spawnedAgent/domain';

/**
 * A started agent as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The agent.
 */
export function makeSpawnedAgent(overrides: Partial<SpawnedAgent> = {}): SpawnedAgent {
  return { name: 'builder', startedAt: 1_767_225_600_000, ...overrides };
}
