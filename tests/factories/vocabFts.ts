import type { VocabFts } from '../../src/models/vocabFts/domain';

/**
 * A word index entry as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The entry.
 */
export function makeVocabFts(overrides: Partial<VocabFts> = {}): VocabFts {
  return { rowid: 1, word: 'lighthouse', vocab: { loaded: false }, ...overrides };
}
