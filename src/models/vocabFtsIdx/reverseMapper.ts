import type { VocabFtsIdx } from './domain';
import type { VocabFtsIdxPrismaModel } from './prisma';

/**
 * Maps an entry back to the row it is stored as. A loaded relation is a row of another table and is left out.
 * The row must not be written: the table belongs to FTS5.
 *
 * @param idx The entry.
 * @returns The row.
 */
export function toVocabFtsIdxPrisma(idx: VocabFtsIdx): VocabFtsIdxPrismaModel {
  return {
    segid: BigInt(idx.segid),
    // Prisma takes bytes over an `ArrayBuffer` only, which a copy guarantees.
    term: new Uint8Array(idx.term),
    pgno: idx.pgno === null ? null : BigInt(idx.pgno),
  };
}
