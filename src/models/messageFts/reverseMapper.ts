import type { MessageFts } from './domain';
import type { MessageFtsPrismaModel } from './prisma';

/**
 * Maps an entry back to the row it is stored as. Only the triggers write the index: never save the result.
 *
 * @param messageFts The entry.
 * @returns The row.
 */
export function toMessageFtsPrisma(messageFts: MessageFts): MessageFtsPrismaModel {
  return { rowid: BigInt(messageFts.rowid), search_text: messageFts.searchText, scope: messageFts.scope };
}
