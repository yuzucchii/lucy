// `messages_fts_config` belongs to FTS5: a write would corrupt search, so there are reads only.
import type { Prisma } from '../../generated/prisma/client';
import type { MessageFtsConfig } from './domain';
import { toMessageFtsConfig } from './mapper';

/**
 * Reads one setting.
 *
 * @param db The connection.
 * @param key The name of the setting.
 * @returns The setting, or undefined.
 */
export async function findMessageFtsConfigByKey(
  db: Prisma.TransactionClient,
  key: string,
): Promise<MessageFtsConfig | undefined> {
  const row = await db.messages_fts_config.findUnique({ where: { k: key } });
  return row ? toMessageFtsConfig(row) : undefined;
}

/**
 * Reads the settings by ascending name.
 *
 * @param db The connection.
 * @param limit The most settings to read.
 * @returns The settings.
 */
export async function findMessageFtsConfigs(db: Prisma.TransactionClient, limit: number): Promise<MessageFtsConfig[]> {
  const rows = await db.messages_fts_config.findMany({ orderBy: { k: 'asc' }, take: limit });
  return rows.map(toMessageFtsConfig);
}

/**
 * Counts the settings.
 *
 * @param db The connection.
 * @returns The number of settings.
 */
export async function countMessageFtsConfigs(db: Prisma.TransactionClient): Promise<number> {
  return db.messages_fts_config.count();
}
