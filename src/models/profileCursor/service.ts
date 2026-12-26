import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { ProfileCursor } from './domain';
import type { FindProfileCursorInput, SaveProfileCursorInput } from './dto';
import { ProfileCursorValidationError } from './errors';
import {
  countProfileCursors,
  deleteProfileCursors,
  findProfileCursorByChannelId,
  upsertProfileCursor,
} from './repository';
import { findProfileCursorInputSchema, saveProfileCursorInputSchema } from './schema';

/** Returns the input as Zod accepts it, or throws {@link ProfileCursorValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new ProfileCursorValidationError(parsed.error);
  return parsed.data;
}

/**
 * Records how far into a channel profiles have been made, replacing the stored position.
 *
 * @param db The connection.
 * @param input The channel and the last message used.
 * @returns The stored position.
 */
export async function saveProfileCursor(
  db: Prisma.TransactionClient,
  input: SaveProfileCursorInput,
): Promise<ProfileCursor> {
  const cursor = validate(saveProfileCursorInputSchema, input);
  await upsertProfileCursor(db, cursor);
  return cursor;
}

/**
 * Reads how far into a channel profiles have been made.
 *
 * @param db The connection.
 * @param input The channel.
 * @returns The position, or undefined.
 */
export async function getProfileCursor(
  db: Prisma.TransactionClient,
  input: FindProfileCursorInput,
): Promise<ProfileCursor | undefined> {
  const { channelId } = validate(findProfileCursorInputSchema, input);
  return findProfileCursorByChannelId(db, channelId);
}

/**
 * Forgets how far every channel has been gone through: each starts anew at the next message seen.
 *
 * @param db The connection.
 * @returns Once they are gone.
 */
export async function clearProfileCursors(db: Prisma.TransactionClient): Promise<void> {
  await deleteProfileCursors(db);
}

/**
 * Says how many cursors are stored.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function getProfileCursorCount(db: Prisma.TransactionClient): Promise<number> {
  return countProfileCursors(db);
}
