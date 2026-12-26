import type { ProfileCursor } from '../../src/models/profileCursor/domain';

/**
 * A profile cursor as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The value.
 */
export function makeProfileCursor(overrides: Partial<ProfileCursor> = {}): ProfileCursor {
  return { channelId: '900000000000000010', messageId: '1100000000000000001', ...overrides };
}
