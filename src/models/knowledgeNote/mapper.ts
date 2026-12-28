import type { KnowledgeNote } from './domain';
import type { KnowledgeNotePrismaModel } from './prisma';

/**
 * Maps a stored row to the domain type.
 *
 * @param row The row.
 * @returns The note.
 */
export function toKnowledgeNote(row: KnowledgeNotePrismaModel): KnowledgeNote {
  return {
    id: row.id,
    guildId: row.guild_id,
    title: row.title,
    text: row.text,
    authorId: row.author_id,
    updatedAt: Number(row.updated_at),
  };
}
