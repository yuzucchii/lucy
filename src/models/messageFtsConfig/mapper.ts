import type { MessageFtsConfig } from './domain';
import type { MessageFtsConfigPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type.
 *
 * @param row The row.
 * @returns The setting.
 */
export function toMessageFtsConfig(row: MessageFtsConfigPrismaModel): MessageFtsConfig {
  return { key: row.k, value: row.v === null ? null : Number(row.v) };
}
