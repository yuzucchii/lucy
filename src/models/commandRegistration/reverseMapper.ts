import type { CommandRegistration } from './domain';
import type { CommandRegistrationPrismaModel } from './prisma';

/**
 * Maps a registration back to the row it is stored as.
 *
 * @param registration The registration.
 * @returns The row.
 */
export function toCommandRegistrationPrisma(registration: CommandRegistration): CommandRegistrationPrismaModel {
  return {
    guild_id: registration.guildId,
    digest: registration.digest,
    joined_at: BigInt(registration.joinedAt),
  };
}
