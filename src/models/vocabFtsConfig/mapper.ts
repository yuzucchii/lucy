import type { VocabFtsConfig } from './domain';
import type { VocabFtsConfigPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type.
 *
 * @param row The row.
 * @returns The setting.
 */
export function toVocabFtsConfig(row: VocabFtsConfigPrismaModel): VocabFtsConfig {
  return { key: row.k, value: row.v === null ? null : Number(row.v) };
}
