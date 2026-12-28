import type { Prisma } from '../../generated/prisma/client';
import type { KnowledgeNote } from './domain';
import type { SaveKnowledgeNoteInput } from './dto';
import { toKnowledgeNote } from './mapper';
import type { KnowledgeNotePrismaModel } from './prisma';
import { toNewKnowledgeNotePrisma } from './reverseMapper';

/** The order of titles in every list, the same on every machine. */
const byTitle = new Intl.Collator('en');

/**
 * Writes a new note.
 *
 * @param db The connection.
 * @param note The note, without a number. Its server must not have one of that title.
 * @returns The note with its number.
 */
export async function insertKnowledgeNote(
  db: Prisma.TransactionClient,
  note: SaveKnowledgeNoteInput,
): Promise<KnowledgeNote> {
  return toKnowledgeNote(await db.knowledge_notes.create({ data: toNewKnowledgeNotePrisma(note) }));
}

/**
 * Replaces what a note says, its title included.
 *
 * @param db The connection.
 * @param id The number of the note, which must exist.
 * @param note What it says from now on.
 * @returns The note as it is now.
 */
export async function updateKnowledgeNote(
  db: Prisma.TransactionClient,
  id: number,
  note: SaveKnowledgeNoteInput,
): Promise<KnowledgeNote> {
  return toKnowledgeNote(
    await db.knowledge_notes.update({ where: { id }, data: toNewKnowledgeNotePrisma(note) }),
  );
}

/**
 * Reads the notes of a server.
 *
 * @param db The connection.
 * @param guildId The server.
 * @returns The notes, by title.
 */
export async function findKnowledgeNotesByGuildId(
  db: Prisma.TransactionClient,
  guildId: string,
): Promise<KnowledgeNote[]> {
  const rows = await db.knowledge_notes.findMany({ where: { guild_id: guildId } });
  return rows
    .map((row: KnowledgeNotePrismaModel): KnowledgeNote => toKnowledgeNote(row))
    .sort((a: KnowledgeNote, b: KnowledgeNote): number => byTitle.compare(a.title, b.title));
}

/**
 * Reads the note of a title, whatever its capitals.
 *
 * @param db The connection.
 * @param guildId The server.
 * @param title The title.
 * @returns The note, or undefined.
 */
export async function findKnowledgeNoteByTitle(
  db: Prisma.TransactionClient,
  guildId: string,
  title: string,
): Promise<KnowledgeNote | undefined> {
  // Compared here: SQLite only knows the capitals of A to Z, and would take "Öffnungszeiten" and "öffnungszeiten"
  // for two titles.
  const wanted = title.toLowerCase();
  const titles = await db.knowledge_notes.findMany({
    where: { guild_id: guildId },
    select: { id: true, title: true },
  });
  const found = titles.find((row: { title: string }): boolean => row.title.toLowerCase() === wanted);
  const row = found && (await db.knowledge_notes.findUnique({ where: { id: found.id } }));
  return row ? toKnowledgeNote(row) : undefined;
}

/**
 * Reads the note of a number.
 *
 * @param db The connection.
 * @param id The number.
 * @returns The note, or undefined.
 */
export async function findKnowledgeNoteById(
  db: Prisma.TransactionClient,
  id: number,
): Promise<KnowledgeNote | undefined> {
  const row = await db.knowledge_notes.findUnique({ where: { id } });
  return row ? toKnowledgeNote(row) : undefined;
}

/**
 * Removes a note.
 *
 * @param db The connection.
 * @param id Its number.
 * @returns How many rows were removed, 0 or 1.
 */
export async function deleteKnowledgeNoteById(db: Prisma.TransactionClient, id: number): Promise<number> {
  const { count } = await db.knowledge_notes.deleteMany({ where: { id } });
  return count;
}

/**
 * Counts the notes of all servers.
 *
 * @param db The connection.
 * @returns Their number.
 */
export async function countKnowledgeNotes(db: Prisma.TransactionClient): Promise<number> {
  return db.knowledge_notes.count();
}
