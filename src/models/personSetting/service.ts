import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { PersonSetting } from './domain';
import type { FindPersonSettingInput, SavePersonSettingInput } from './dto';
import { PersonSettingValidationError } from './errors';
import {
  countPersonSettings,
  deletePersonSettingByUserId,
  findPersonSettingByUserId,
  upsertPersonSetting,
} from './repository';
import { findPersonSettingInputSchema, savePersonSettingInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link PersonSettingValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new PersonSettingValidationError(parsed.error);
  return parsed.data;
}

/**
 * Stores what a person set, replacing what they set before.
 *
 * @param db The connection.
 * @param input The person and their settings.
 * @returns The stored settings.
 */
export async function savePersonSetting(
  db: Prisma.TransactionClient,
  input: SavePersonSettingInput,
): Promise<PersonSetting> {
  const setting = validate(savePersonSettingInputSchema, input);
  await upsertPersonSetting(db, setting);
  return setting;
}

/**
 * Reads what a person set.
 *
 * @param db The connection.
 * @param input The person.
 * @returns Their settings, or undefined when they set nothing.
 */
export async function getPersonSetting(
  db: Prisma.TransactionClient,
  input: FindPersonSettingInput,
): Promise<PersonSetting | undefined> {
  const { userId } = validate(findPersonSettingInputSchema, input);
  return findPersonSettingByUserId(db, userId);
}

/**
 * Forgets what a person set.
 *
 * @param db The connection.
 * @param input The person.
 * @returns Whether they had set something.
 */
export async function removePersonSetting(
  db: Prisma.TransactionClient,
  input: FindPersonSettingInput,
): Promise<boolean> {
  const { userId } = validate(findPersonSettingInputSchema, input);
  return (await deletePersonSettingByUserId(db, userId)) > 0;
}

/**
 * Says how many people have settings stored.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function getPersonSettingCount(db: Prisma.TransactionClient): Promise<number> {
  return countPersonSettings(db);
}
