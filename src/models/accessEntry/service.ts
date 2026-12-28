import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { AccessEntry } from './domain';
import type { RemoveAccessEntryInput, SaveAccessEntryInput } from './dto';
import { AccessEntryValidationError } from './errors';
import { countAccessEntries, deleteAccessEntryBySubject, findAccessEntries, upsertAccessEntry } from './repository';
import { removeAccessEntryInputSchema, saveAccessEntryInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link AccessEntryValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new AccessEntryValidationError(parsed.error);
  return parsed.data;
}

/**
 * Stores what a person or role may do, replacing what was stored for them before.
 *
 * @param db The connection.
 * @param input The entry.
 * @returns The stored entry.
 */
export async function saveAccessEntry(
  db: Prisma.TransactionClient,
  input: SaveAccessEntryInput,
): Promise<AccessEntry> {
  const entry = validate(saveAccessEntryInputSchema, input);
  await upsertAccessEntry(db, entry);
  return entry;
}

/**
 * Removes the entry of a person or role.
 *
 * @param db The connection.
 * @param input The person or role.
 * @returns Whether there was one.
 */
export async function removeAccessEntry(
  db: Prisma.TransactionClient,
  input: RemoveAccessEntryInput,
): Promise<boolean> {
  const { subjectKind, subjectId } = validate(removeAccessEntryInputSchema, input);
  return (await deleteAccessEntryBySubject(db, subjectKind, subjectId)) > 0;
}

/**
 * Lists all entries, also those that have expired.
 *
 * @param db The connection.
 * @returns The entries, oldest first, and by kind and id among those added at the same time.
 */
export async function getAccessEntries(db: Prisma.TransactionClient): Promise<AccessEntry[]> {
  return findAccessEntries(db);
}

/**
 * Says how many entries are stored.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function getAccessEntryCount(db: Prisma.TransactionClient): Promise<number> {
  return countAccessEntries(db);
}
