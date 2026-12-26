import type { DeletedMessage } from './domain';
import type { DeletedMessagePrismaModel } from './prisma';

/**
 * Maps a deleted message back to the row it is stored as. Loaded relations are rows of other tables and are left
 * out.
 *
 * @param message The deleted message.
 * @returns The row.
 */
export function toDeletedMessagePrisma(message: DeletedMessage): DeletedMessagePrismaModel {
  return { id: BigInt(message.id) };
}
