import type { VocabFts } from './domain';
import { VocabFtsDataError } from './errors';
import type { VocabFtsPrismaModel } from './prisma';
import { vocabFtsRowSchema } from './schema';

/**
 * Maps a stored row to the domain type, with no relation loaded.
 *
 * @param row The row.
 * @returns The entry.
 */
export function toVocabFts(row: VocabFtsPrismaModel): VocabFts {
  // FTS5 columns have no type and vocabulary ids are numbers, so both are checked here.
  const parsed = vocabFtsRowSchema.safeParse({ rowid: Number(row.rowid), word: row.word });
  if (!parsed.success) throw new VocabFtsDataError(parsed.error);
  return { rowid: parsed.data.rowid, word: parsed.data.word, vocab: { loaded: false } };
}
