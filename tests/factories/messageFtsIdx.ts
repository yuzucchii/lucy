import type { MessageFtsIdx } from '../../src/models/messageFtsIdx/domain';

/**
 * A term index entry of `messages_fts` as the database gives it. The default is the entry for the first page of
 * the first segment.
 *
 * @param overrides The fields that matter to the test.
 * @returns The entry.
 */
export function makeMessageFtsIdx(overrides: Partial<MessageFtsIdx> = {}): MessageFtsIdx {
  return { segid: 1, term: new Uint8Array(), pgno: 2, page: { loaded: false }, ...overrides };
}
