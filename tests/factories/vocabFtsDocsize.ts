import type { VocabFtsDocsize } from '../../src/models/vocabFtsDocsize/domain';

/**
 * A word size entry as the database gives it. The bytes say eight trigrams, as for `lighthouse`.
 *
 * @param overrides The fields that matter to the test.
 * @returns The entry.
 */
export function makeVocabFtsDocsize(overrides: Partial<VocabFtsDocsize> = {}): VocabFtsDocsize {
  return { id: 1, sz: new Uint8Array([8]), vocab: { loaded: false }, ...overrides };
}
