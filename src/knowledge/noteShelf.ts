import type { Database } from '../database';
import type { Prisma } from '../generated/prisma/client';
import { getKnowledgeNotes, type KnowledgeNote } from '../models/knowledgeNote';
import { type IndexedNote, indexNote } from './rank';

/** The notes of every server that was asked about, in memory as the database has them. */
export class NoteShelf {
  /** The notes of each server, by title, once they are read. */
  private readonly servers = new Map<string, Promise<readonly IndexedNote[]>>();

  /**
   * @param database Where the notes are kept.
   */
  constructor(
    /** Where the notes are kept. */
    private readonly database: Database,
  ) {}

  /**
   * Gives the notes of a server. Only the first time are they read from the database.
   *
   * @param guildId The server.
   * @returns The notes, by title.
   */
  of(guildId: string): Promise<readonly IndexedNote[]> {
    const known = this.servers.get(guildId);
    if (known) return known;
    const loading = this.database
      .run((db: Prisma.TransactionClient) => getKnowledgeNotes(db, { guildId }))
      .then((notes: KnowledgeNote[]): readonly IndexedNote[] => notes.map(indexNote))
      .catch((error: unknown): never => {
        // Read again by whoever asks next.
        this.servers.delete(guildId);
        throw error;
      });
    this.servers.set(guildId, loading);
    return loading;
  }

  /**
   * Changes notes of a server, in the database and then here. When it fails, nothing has changed in either.
   *
   * @param guildId The server.
   * @param write What to change. All of it is written or none.
   * @returns What `write` returns.
   */
  async change<T>(guildId: string, write: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    const before = new Map((await this.of(guildId)).map((one: IndexedNote): [number, IndexedNote] => [one.note.id, one]));
    const [result, notes] = await this.database.transaction(
      async (db: Prisma.TransactionClient): Promise<[T, KnowledgeNote[]]> => [
        await write(db),
        await getKnowledgeNotes(db, { guildId }),
      ],
    );
    const now = notes.map((note: KnowledgeNote): IndexedNote => {
      const known = before.get(note.id);
      const isSame = known?.note.title === note.title && known.note.text === note.text;
      return isSame ? { ...known, note } : indexNote(note);
    });
    this.servers.set(guildId, Promise.resolve(now));
    return result;
  }
}
