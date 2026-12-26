import type { Vocab } from './domain';
import type { VocabPrismaModel } from './prisma';

/**
 * Maps a word back to the row it is stored as. Loaded relations are rows of other tables and are left out.
 *
 * @param vocab The word.
 * @returns The row.
 */
export function toVocabPrisma(vocab: Vocab): VocabPrismaModel {
  return { id: vocab.id, word: vocab.word };
}
