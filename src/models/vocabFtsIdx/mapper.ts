import type { VocabFtsIdx } from './domain';
import type { VocabFtsIdxPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type, with no relation loaded.
 *
 * @param row The row.
 * @returns The entry.
 */
export function toVocabFtsIdx(row: VocabFtsIdxPrismaModel): VocabFtsIdx {
  return {
    segid: Number(row.segid),
    term: row.term,
    pgno: row.pgno === null ? null : Number(row.pgno),
    page: { loaded: false },
  };
}
