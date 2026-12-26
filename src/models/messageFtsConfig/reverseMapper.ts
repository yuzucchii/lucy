import type { MessageFtsConfig } from './domain';
import type { MessageFtsConfigPrismaModel } from './prisma';

/**
 * Maps a setting back to the row it is stored as. The row must not be written: the table belongs to FTS5.
 *
 * @param config The setting.
 * @returns The row.
 */
export function toMessageFtsConfigPrisma(config: MessageFtsConfig): MessageFtsConfigPrismaModel {
  return { k: config.key, v: config.value === null ? null : BigInt(config.value) };
}
