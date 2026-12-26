import type { VocabFts } from './domain';
import type { VocabFtsPrismaModel } from './prisma';

/**
 * Maps an entry back to the row it is stored as. Loaded relations are rows of other tables and are left out.
 *
 * @param vocabFts The entry.
 * @returns The row.
 */
export function toVocabFtsPrisma(vocabFts: VocabFts): VocabFtsPrismaModel {
  return { rowid: BigInt(vocabFts.rowid), word: vocabFts.word };
}
