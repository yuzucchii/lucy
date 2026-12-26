import type { VocabFtsData } from './domain';
import type { VocabFtsDataPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type, with no relation loaded.
 *
 * @param row The row.
 * @returns The block.
 */
export function toVocabFtsData(row: VocabFtsDataPrismaModel): VocabFtsData {
  return { id: row.id, block: row.block, indexEntry: { loaded: false } };
}
