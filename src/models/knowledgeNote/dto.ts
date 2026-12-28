import type { KnowledgeNote } from './domain';

/** A note to store, in place of the one of the same title. The database numbers a new one. */
export type SaveKnowledgeNoteInput = Omit<KnowledgeNote, 'id'>;

/** What a stored note says from now on. */
export type ChangeKnowledgeNoteInput = KnowledgeNote;

/** The notes of one server. */
export interface FindKnowledgeNotesInput {
  /** The server's snowflake. */
  readonly guildId: string;
}

/** One note by its title. */
export interface FindKnowledgeNoteInput {
  /** The snowflake of the server it belongs to. */
  readonly guildId: string;
  /** Its title, in any capitals. */
  readonly title: string;
}
