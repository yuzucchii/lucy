import type { VocabDelete } from './domain';
import type { VocabDeletePrismaModel } from './prisma';

/**
 * Maps a variant back to the row it is stored as. Loaded relations are rows of other tables and are left out.
 *
 * @param vocabDelete The variant.
 * @returns The row.
 */
export function toVocabDeletePrisma(vocabDelete: VocabDelete): VocabDeletePrismaModel {
  return { variant: vocabDelete.variant, word_id: vocabDelete.wordId };
}
