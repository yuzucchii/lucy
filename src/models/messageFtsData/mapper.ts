import type { MessageFtsData } from './domain';
import type { MessageFtsDataPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type, with no relation loaded.
 *
 * @param row The row.
 * @returns The block.
 */
export function toMessageFtsData(row: MessageFtsDataPrismaModel): MessageFtsData {
  return { id: row.id, block: row.block, indexEntry: { loaded: false } };
}
