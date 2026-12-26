import type { VocabDelete } from '../../src/models/vocabDelete/domain';

/**
 * A deletion variant as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The variant.
 */
export function makeVocabDelete(overrides: Partial<VocabDelete> = {}): VocabDelete {
  return { variant: 'ighthouse', wordId: 1, word: { loaded: false }, ...overrides };
}
