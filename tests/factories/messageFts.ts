import type { MessageFts } from '../../src/models/messageFts/domain';

/**
 * A message index entry as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The entry.
 */
export function makeMessageFts(overrides: Partial<MessageFts> = {}): MessageFts {
  return {
    rowid: '1234567890123456789',
    searchText: 'the old lighthouse',
    scope: 'g100 c200',
    message: { loaded: false },
    ...overrides,
  };
}
