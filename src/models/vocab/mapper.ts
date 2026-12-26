import type { Vocab } from './domain';
import type { VocabPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type, with no relation loaded.
 *
 * @param row The row.
 * @returns The word.
 */
export function toVocab(row: VocabPrismaModel): Vocab {
  return { id: row.id, word: row.word, deletes: { loaded: false }, fts: { loaded: false }, docsize: { loaded: false } };
}
