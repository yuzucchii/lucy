import type { MessageFtsDocsize } from '../../src/models/messageFtsDocsize/domain';

/**
 * A message size entry as the database gives it. The bytes say three words, then two of scope.
 *
 * @param overrides The fields that matter to the test.
 * @returns The entry.
 */
export function makeMessageFtsDocsize(overrides: Partial<MessageFtsDocsize> = {}): MessageFtsDocsize {
  return { id: '1234567890123456789', sz: new Uint8Array([3, 2]), message: { loaded: false }, ...overrides };
}
