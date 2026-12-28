import type { UsageDay } from '../../src/models/usageDay/domain';

/**
 * A person's usage of one day as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The usage.
 */
export function makeUsageDay(overrides: Partial<UsageDay> = {}): UsageDay {
  return {
    userId: '800000000000000001',
    day: '2026-01-01',
    questions: 1,
    promptTokens: 1_200,
    completionTokens: 90,
    ...overrides,
  };
}
