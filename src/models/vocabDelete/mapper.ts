import type { VocabDelete } from './domain';
import type { VocabDeletePrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type, with no relation loaded.
 *
 * @param row The row.
 * @returns The variant.
 */
export function toVocabDelete(row: VocabDeletePrismaModel): VocabDelete {
  return { variant: row.variant, wordId: row.word_id, word: { loaded: false } };
}
