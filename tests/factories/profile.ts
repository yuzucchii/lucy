import type { Profile } from '../../src/models/profile/domain';

/**
 * A profile as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The value.
 */
export function makeProfile(overrides: Partial<Profile> = {}): Profile {
  return { userId: '800000000000000001', updatedAt: 1_767_225_600_000, detailCount: 3, ...overrides };
}
