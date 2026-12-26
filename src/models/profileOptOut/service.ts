import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { ProfileOptOut } from './domain';
import type { FindProfileOptOutInput, RecordProfileOptOutInput } from './dto';
import { ProfileOptOutValidationError } from './errors';
import { addProfileOptOut, countProfileOptOuts, findProfileOptOutByUserId } from './repository';
import { findProfileOptOutInputSchema, recordProfileOptOutInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link ProfileOptOutValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ProfileOptOutValidationError(parsed.error);
  return parsed.data;
}

/**
 * Records that a person opted out. Recording it again changes nothing.
 *
 * @param db The connection.
 * @param input The person and when they opted out.
 * @returns The stored opt-out, with the time of the first one.
 */
export async function recordProfileOptOut(
  db: Prisma.TransactionClient,
  input: RecordProfileOptOutInput,
): Promise<ProfileOptOut> {
  return addProfileOptOut(db, validate(recordProfileOptOutInputSchema, input));
}

/**
 * Says whether a person opted out.
 *
 * @param db The connection.
 * @param input The person.
 * @returns Whether they did.
 */
export async function isProfileOptedOut(
  db: Prisma.TransactionClient,
  input: FindProfileOptOutInput,
): Promise<boolean> {
  const { userId } = validate(findProfileOptOutInputSchema, input);
  return (await findProfileOptOutByUserId(db, userId)) !== undefined;
}

/**
 * Says how many opt-outs are stored.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function getProfileOptOutCount(db: Prisma.TransactionClient): Promise<number> {
  return countProfileOptOuts(db);
}
