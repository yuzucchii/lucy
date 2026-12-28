import type { SaveKnowledgeNoteInput } from './dto';
import type { KnowledgeNotePrismaModel } from './prisma';

/**
 * Maps what a note says to the row it is stored as. The database adds the number.
 *
 * @param note The note.
 * @returns The row without its id.
 */
export function toNewKnowledgeNotePrisma(note: SaveKnowledgeNoteInput): Omit<KnowledgeNotePrismaModel, 'id'> {
  return {
    guild_id: note.guildId,
    title: note.title,
    text: note.text,
    author_id: note.authorId,
    updated_at: BigInt(note.updatedAt),
  };
}
