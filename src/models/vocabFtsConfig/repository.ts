// `vocab_fts_config` belongs to FTS5: a write would corrupt search, so there are reads only.
import type { Prisma } from '../../generated/prisma/client';
import type { VocabFtsConfig } from './domain';
import { toVocabFtsConfig } from './mapper';

/**
 * Reads one setting.
 *
 * @param db The connection.
 * @param key The name of the setting.
 * @returns The setting, or undefined.
 */
export async function findVocabFtsConfigByKey(
  db: Prisma.TransactionClient,
  key: string,
): Promise<VocabFtsConfig | undefined> {
  const row = await db.vocab_fts_config.findUnique({ where: { k: key } });
  return row ? toVocabFtsConfig(row) : undefined;
}

/**
 * Reads the settings by ascending name.
 *
 * @param db The connection.
 * @param limit The most settings to read.
 * @returns The settings.
 */
export async function findVocabFtsConfigs(db: Prisma.TransactionClient, limit: number): Promise<VocabFtsConfig[]> {
  const rows = await db.vocab_fts_config.findMany({ orderBy: { k: 'asc' }, take: limit });
  return rows.map(toVocabFtsConfig);
}

/**
 * Counts the settings.
 *
 * @param db The connection.
 * @returns The number of settings.
 */
export async function countVocabFtsConfigs(db: Prisma.TransactionClient): Promise<number> {
  return db.vocab_fts_config.count();
}
