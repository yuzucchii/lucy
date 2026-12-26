import type { MessageFtsData } from './domain';
import type { MessageFtsDataPrismaModel } from './prisma';

/**
 * Maps a block back to the row it is stored as. Loaded relations are left out. The row must not be written: the
 * table belongs to FTS5.
 *
 * @param data The block.
 * @returns The row.
 */
export function toMessageFtsDataPrisma(data: MessageFtsData): MessageFtsDataPrismaModel {
  // Prisma takes bytes over an `ArrayBuffer` only, which a copy guarantees.
  return { id: data.id, block: data.block === null ? null : new Uint8Array(data.block) };
}
