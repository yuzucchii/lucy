import type { MessageFtsData } from '../../src/models/messageFtsData/domain';

/**
 * A block of `messages_fts` as the database gives it. The default is the totals FTS5 keeps in block 1 after one
 * message of two words: one row, two tokens of text and two of scope.
 *
 * @param overrides The fields that matter to the test.
 * @returns The block.
 */
export function makeMessageFtsData(overrides: Partial<MessageFtsData> = {}): MessageFtsData {
  return { id: 1n, block: new Uint8Array([1, 2, 2]), indexEntry: { loaded: false }, ...overrides };
}
