import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { Profile } from './domain';
import type { RemoveProfileInput, SaveProfileInput } from './dto';
import { ProfileValidationError } from './errors';
import { countProfiles, deleteProfileByUserId, findProfiles, upsertProfile } from './repository';
import { removeProfileInputSchema, saveProfileInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link ProfileValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ProfileValidationError(parsed.error);
  return parsed.data;
}

/**
 * Records that a person has a profile, replacing what was recorded before.
 *
 * @param db The connection.
 * @param input The person, when the profile was written and how many details it holds.
 * @returns The stored profile.
 */
export async function saveProfile(db: Prisma.TransactionClient, input: SaveProfileInput): Promise<Profile> {
  const profile = validate(saveProfileInputSchema, input);
  await upsertProfile(db, profile);
  return profile;
}

/**
 * Forgets that a person has a profile.
 *
 * @param db The connection.
 * @param input The person.
 * @returns Whether one was recorded.
 */
export async function removeProfile(db: Prisma.TransactionClient, input: RemoveProfileInput): Promise<boolean> {
  const { userId } = validate(removeProfileInputSchema, input);
  return (await deleteProfileByUserId(db, userId)) > 0;
}

/**
 * Lists all profiles.
 *
 * @param db The connection.
 * @returns The profiles, by user id.
 */
export async function getProfiles(db: Prisma.TransactionClient): Promise<Profile[]> {
  return findProfiles(db);
}

/**
 * Says how many profiles are stored.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function getProfileCount(db: Prisma.TransactionClient): Promise<number> {
  return countProfiles(db);
}
