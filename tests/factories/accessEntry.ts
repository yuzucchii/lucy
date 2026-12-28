import type { AccessEntry } from '../../src/models/accessEntry/domain';

/**
 * An access entry as the database gives it: a person who is a member, with nothing special.
 *
 * @param overrides The fields that matter to the test.
 * @returns The entry.
 */
export function makeAccessEntry(overrides: Partial<AccessEntry> = {}): AccessEntry {
  return {
    subjectKind: 'user',
    subjectId: '800000000000000001',
    guildId: null,
    level: 'member',
    granted: [],
    withheld: [],
    dailyQuestions: null,
    expiresAt: null,
    addedBy: null,
    addedAt: 1_767_225_600_000,
    ...overrides,
  };
}
