import type { VocabFtsDocsize } from './domain';
import { VocabFtsDocsizeDataError } from './errors';
import type { VocabFtsDocsizePrismaModel } from './prisma';
import { vocabFtsDocsizeRowSchema } from './schema';

/**
 * Maps a stored row to the domain type, with no relation loaded.
 *
 * @param row The row.
 * @returns The entry.
 */
export function toVocabFtsDocsize(row: VocabFtsDocsizePrismaModel): VocabFtsDocsize {
  // The column is 64 bits wide and vocabulary ids are numbers, so the conversion is checked.
  const parsed = vocabFtsDocsizeRowSchema.safeParse({ id: Number(row.id), sz: row.sz });
  if (!parsed.success) throw new VocabFtsDocsizeDataError(parsed.error);
  return { id: parsed.data.id, sz: parsed.data.sz, vocab: { loaded: false } };
}
