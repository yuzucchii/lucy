import type { DeletedMessage } from './domain';
import type { DeletedMessagePrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type, with no relation loaded.
 *
 * @param row The row.
 * @returns The deleted message.
 */
export function toDeletedMessage(row: DeletedMessagePrismaModel): DeletedMessage {
  return { id: row.id.toString(), message: { loaded: false } };
}
