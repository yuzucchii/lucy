import type { AllowedUser } from '../../src/models/allowedUser/domain';

/**
 * An allowed user as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The value.
 */
export function makeAllowedUser(overrides: Partial<AllowedUser> = {}): AllowedUser {
  return { userId: '800000000000000001', level: 'member', addedAt: 1_767_225_600_000, ...overrides };
}
