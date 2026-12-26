import type { VocabFtsData } from './domain';
import type { VocabFtsDataPrismaModel } from './prisma';

/**
 * Maps a block back to the row it is stored as. A loaded relation is a row of another table and is left out.
 * The row must not be written: the table belongs to FTS5.
 *
 * @param data The block.
 * @returns The row.
 */
export function toVocabFtsDataPrisma(data: VocabFtsData): VocabFtsDataPrismaModel {
  // Prisma takes bytes over an `ArrayBuffer` only, which a copy guarantees.
  return { id: data.id, block: data.block === null ? null : new Uint8Array(data.block) };
}
