import type { MessageFts } from './domain';
import type { MessageFtsPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type, with no relation loaded.
 *
 * @param row The row.
 * @returns The entry.
 */
export function toMessageFts(row: MessageFtsPrismaModel): MessageFts {
  return { rowid: row.rowid.toString(), searchText: row.search_text, scope: row.scope, message: { loaded: false } };
}
