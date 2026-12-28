import type { PersonSetting } from '../../src/models/personSetting/domain';

/**
 * A person's settings as the database gives them.
 *
 * @param overrides The fields that matter to the test.
 * @returns The settings.
 */
export function makePersonSetting(overrides: Partial<PersonSetting> = {}): PersonSetting {
  return { userId: '800000000000000001', timeZone: 'Europe/Berlin', ...overrides };
}
