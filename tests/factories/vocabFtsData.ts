import type { VocabFtsData } from '../../src/models/vocabFtsData/domain';

/**
 * A block of `vocab_fts` as the database gives it. The default is the totals FTS5 keeps in block 1 after the word
 * `hello`: one row of three trigrams.
 *
 * @param overrides The fields that matter to the test.
 * @returns The block.
 */
export function makeVocabFtsData(overrides: Partial<VocabFtsData> = {}): VocabFtsData {
  return { id: 1n, block: new Uint8Array([1, 3]), indexEntry: { loaded: false }, ...overrides };
}
