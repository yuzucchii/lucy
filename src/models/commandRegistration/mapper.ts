import type { CommandRegistration } from './domain';
import type { CommandRegistrationPrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type.
 *
 * @param row The row.
 * @returns The registration.
 */
export function toCommandRegistration(row: CommandRegistrationPrismaModel): CommandRegistration {
  return { guildId: row.guild_id, digest: row.digest, joinedAt: Number(row.joined_at) };
}
