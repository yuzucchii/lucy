import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { CommandRegistration } from './domain';
import type { FindCommandRegistrationInput, SaveCommandRegistrationInput } from './dto';
import { CommandRegistrationValidationError } from './errors';
import {
  countCommandRegistrations,
  findCommandRegistrationByGuildId,
  upsertCommandRegistration,
} from './repository';
import { findCommandRegistrationInputSchema, saveCommandRegistrationInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link CommandRegistrationValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new CommandRegistrationValidationError(parsed.error);
  return parsed.data;
}

/**
 * Records what a server was given, in place of what was recorded before.
 *
 * @param db The connection.
 * @param input The registration.
 * @returns The stored registration.
 */
export async function saveCommandRegistration(
  db: Prisma.TransactionClient,
  input: SaveCommandRegistrationInput,
): Promise<CommandRegistration> {
  const registration = validate(saveCommandRegistrationInputSchema, input);
  await upsertCommandRegistration(db, registration);
  return registration;
}

/**
 * Says what a server was last given.
 *
 * @param db The connection.
 * @param input The server.
 * @returns The registration, or undefined for a server that never got the commands.
 */
export async function getCommandRegistration(
  db: Prisma.TransactionClient,
  input: FindCommandRegistrationInput,
): Promise<CommandRegistration | undefined> {
  const { guildId } = validate(findCommandRegistrationInputSchema, input);
  return findCommandRegistrationByGuildId(db, guildId);
}

/**
 * Says how many registrations are stored.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function getCommandRegistrationCount(db: Prisma.TransactionClient): Promise<number> {
  return countCommandRegistrations(db);
}
