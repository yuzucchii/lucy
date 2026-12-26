import type { ProfileOptOut } from '../../src/models/profileOptOut/domain';

/**
 * An opt-out as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The value.
 */
export function makeProfileOptOut(overrides: Partial<ProfileOptOut> = {}): ProfileOptOut {
  return { userId: '800000000000000001', optedOutAt: 1_767_225_600_000, ...overrides };
}
