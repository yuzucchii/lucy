import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { AllowedUser } from './domain';
import type { RemoveAllowedUserInput, SaveAllowedUserInput } from './dto';
import { AllowedUserValidationError } from './errors';
import { countAllowedUsers, deleteAllowedUserByUserId, findAllowedUsers, upsertAllowedUser } from './repository';
import { removeAllowedUserInputSchema, saveAllowedUserInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link AllowedUserValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new AllowedUserValidationError(parsed.error);
  return parsed.data;
}

/**
 * Allows someone, replacing what was granted to them before.
 *
 * @param db The connection.
 * @param input The person, the level and when it was granted.
 * @returns The stored user.
 */
export async function saveAllowedUser(
  db: Prisma.TransactionClient,
  input: SaveAllowedUserInput,
): Promise<AllowedUser> {
  const user = validate(saveAllowedUserInputSchema, input);
  await upsertAllowedUser(db, user);
  return user;
}

/**
 * Stops allowing someone.
 *
 * @param db The connection.
 * @param input The person.
 * @returns Whether they were allowed.
 */
export async function removeAllowedUser(
  db: Prisma.TransactionClient,
  input: RemoveAllowedUserInput,
): Promise<boolean> {
  const { userId } = validate(removeAllowedUserInputSchema, input);
  return (await deleteAllowedUserByUserId(db, userId)) > 0;
}

/**
 * Lists everyone allowed.
 *
 * @param db The connection.
 * @returns The users, the first added first, and by id among those added at the same time.
 */
export async function getAllowedUsers(db: Prisma.TransactionClient): Promise<AllowedUser[]> {
  return findAllowedUsers(db);
}

/**
 * Says how many allowed users are stored.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function getAllowedUserCount(db: Prisma.TransactionClient): Promise<number> {
  return countAllowedUsers(db);
}
