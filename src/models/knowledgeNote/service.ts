import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client';
import type { KnowledgeNote } from './domain';
import type {
  ChangeKnowledgeNoteInput,
  FindKnowledgeNoteInput,
  FindKnowledgeNotesInput,
  SaveKnowledgeNoteInput,
} from './dto';
import { KnowledgeNoteMissingError, KnowledgeNoteValidationError } from './errors';
import {
  countKnowledgeNotes,
  deleteKnowledgeNoteById,
  findKnowledgeNoteById,
  findKnowledgeNoteByTitle,
  findKnowledgeNotesByGuildId,
  insertKnowledgeNote,
  updateKnowledgeNote,
} from './repository';
import {
  changeKnowledgeNoteInputSchema,
  findKnowledgeNoteInputSchema,
  findKnowledgeNotesInputSchema,
  saveKnowledgeNoteInputSchema,
} from './schema';

/** Returns the input as Zod accepts it, or throws {@link KnowledgeNoteValidationError}. */
function validate<Output>(schema: z.ZodType<Output>, input: unknown): Output {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new KnowledgeNoteValidationError(parsed.error);
  return parsed.data;
}

/**
 * Stores a note, replacing the one of the same title in that server, whatever its capitals.
 *
 * @param db The connection.
 * @param input The note.
 * @returns The stored note. One that replaces another keeps its number.
 */
export async function saveKnowledgeNote(
  db: Prisma.TransactionClient,
  input: SaveKnowledgeNoteInput,
): Promise<KnowledgeNote> {
  const note = validate(saveKnowledgeNoteInputSchema, input);
  const replaced = await findKnowledgeNoteByTitle(db, note.guildId, note.title);
  return replaced ? updateKnowledgeNote(db, replaced.id, note) : insertKnowledgeNote(db, note);
}

/**
 * Changes a stored note, its title included. Another note of that server that has the new title is removed. Run it in
 * a transaction, so that neither happens without the other.
 *
 * @param db The connection.
 * @param input The number of the note, and what it says from now on.
 * @returns The note as it is now. Throws {@link KnowledgeNoteMissingError} when that server has no such note.
 */
export async function changeKnowledgeNote(
  db: Prisma.TransactionClient,
  input: ChangeKnowledgeNoteInput,
): Promise<KnowledgeNote> {
  const { id, ...note } = validate(changeKnowledgeNoteInputSchema, input);
  const stored = await findKnowledgeNoteById(db, id);
  if (stored?.guildId !== note.guildId) throw new KnowledgeNoteMissingError(id);
  const holder = await findKnowledgeNoteByTitle(db, note.guildId, note.title);
  if (holder && holder.id !== id) await deleteKnowledgeNoteById(db, holder.id);
  return updateKnowledgeNote(db, id, note);
}

/**
 * Lists the notes of a server.
 *
 * @param db The connection.
 * @param input The server.
 * @returns The notes, by title.
 */
export async function getKnowledgeNotes(
  db: Prisma.TransactionClient,
  input: FindKnowledgeNotesInput,
): Promise<KnowledgeNote[]> {
  const { guildId } = validate(findKnowledgeNotesInputSchema, input);
  return findKnowledgeNotesByGuildId(db, guildId);
}

/**
 * Reads one note.
 *
 * @param db The connection.
 * @param input The server and the title, in any capitals.
 * @returns The note, or undefined.
 */
export async function getKnowledgeNote(
  db: Prisma.TransactionClient,
  input: FindKnowledgeNoteInput,
): Promise<KnowledgeNote | undefined> {
  const { guildId, title } = validate(findKnowledgeNoteInputSchema, input);
  return findKnowledgeNoteByTitle(db, guildId, title);
}

/**
 * Removes one note.
 *
 * @param db The connection.
 * @param input The server and the title, in any capitals.
 * @returns Whether there was one.
 */
export async function removeKnowledgeNote(
  db: Prisma.TransactionClient,
  input: FindKnowledgeNoteInput,
): Promise<boolean> {
  const note = await getKnowledgeNote(db, input);
  return note !== undefined && (await deleteKnowledgeNoteById(db, note.id)) > 0;
}

/**
 * Says how many notes all servers have together.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function getKnowledgeNoteCount(db: Prisma.TransactionClient): Promise<number> {
  return countKnowledgeNotes(db);
}
