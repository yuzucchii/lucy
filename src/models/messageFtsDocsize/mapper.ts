import type { MessageFtsDocsize } from './domain';
import type { MessageFtsDocsizePrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type, with no relation loaded.
 *
 * @param row The row.
 * @returns The entry.
 */
export function toMessageFtsDocsize(row: MessageFtsDocsizePrismaModel): MessageFtsDocsize {
  return { id: row.id.toString(), sz: row.sz, message: { loaded: false } };
}
