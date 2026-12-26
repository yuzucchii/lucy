import type { Prisma } from '../../generated/prisma/client';
import type { CommandRegistration } from './domain';
import { toCommandRegistration } from './mapper';
import { toCommandRegistrationPrisma } from './reverseMapper';

/**
 * Stores a server's registration, replacing the one stored for the server.
 *
 * @param db The connection.
 * @param registration The registration.
 * @returns Once it is written.
 */
export async function upsertCommandRegistration(
  db: Prisma.TransactionClient,
  registration: CommandRegistration,
): Promise<void> {
  const row = toCommandRegistrationPrisma(registration);
  await db.command_registrations.upsert({ where: { guild_id: row.guild_id }, create: row, update: row });
}

/**
 * Reads a server's registration.
 *
 * @param db The connection.
 * @param guildId The server.
 * @returns The registration, or undefined.
 */
export async function findCommandRegistrationByGuildId(
  db: Prisma.TransactionClient,
  guildId: string,
): Promise<CommandRegistration | undefined> {
  const row = await db.command_registrations.findUnique({ where: { guild_id: guildId } });
  return row ? toCommandRegistration(row) : undefined;
}

/**
 * Counts the registrations.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function countCommandRegistrations(db: Prisma.TransactionClient): Promise<number> {
  return db.command_registrations.count();
}
