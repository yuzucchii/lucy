import type { Vocab } from '../../src/models/vocab/domain';

/**
 * A word as the database gives it.
 *
 * @param overrides The fields that matter to the test.
 * @returns The word.
 */
export function makeVocab(overrides: Partial<Vocab> = {}): Vocab {
  return {
    id: 1,
    word: 'lighthouse',
    deletes: { loaded: false },
    fts: { loaded: false },
    docsize: { loaded: false },
    ...overrides,
  };
}
