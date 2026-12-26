import type { MessageFtsDocsize } from './domain';
import type { MessageFtsDocsizePrismaModel } from './prisma';

/**
 * Maps an entry back to the row it is stored as. Only FTS5 writes the table: never save the result.
 *
 * @param docsize The entry.
 * @returns The row.
 */
export function toMessageFtsDocsizePrisma(docsize: MessageFtsDocsize): MessageFtsDocsizePrismaModel {
  // Prisma wants bytes backed by an `ArrayBuffer`, which a copy is.
  return { id: BigInt(docsize.id), sz: docsize.sz === null ? null : new Uint8Array(docsize.sz) };
}
