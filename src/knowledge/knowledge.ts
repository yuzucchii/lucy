import type { AccessList, Actor } from '../access';
import type { Database } from '../database';
import type { Reply } from '../discord/reply';
import type { Prisma } from '../generated/prisma/client';
import {
  changeKnowledgeNote,
  type KnowledgeNote,
  removeKnowledgeNote,
  saveKnowledgeNote,
} from '../models/knowledgeNote';
import { Refusal } from '../refusal';
import { type SerialQueue, serialQueue } from '../serialQueue';
import { checkedDraft, isUnchanged, NOTE_LIMITS, type NoteDraft, type NoteVersion, titleKey, versionOf } from './noteDraft';
import { NoteShelf } from './noteShelf';
import { OpenQuestions } from './openQuestions';
import { notesForPrompt } from './promptNotes';
import { type IndexedNote, rankNotes, suggestNotes } from './rank';

/** What the server notes work with. */
export interface KnowledgeOptions {
  /** Where they are kept. */
  readonly database: Database;
  /** Says who may change them. */
  readonly access: AccessList;
  /** The clock, in milliseconds. */
  readonly now: () => number;
}

/** A note to save, and what whoever saves it has seen and agreed to. */
export interface SaveRequest extends NoteDraft {
  /** The note it was made from, as it was then; absent for a new one. */
  readonly edits?: NoteVersion;
  /** The other note of that title that it may replace, as it was shown to them; absent when they agreed to none. */
  readonly replaces?: NoteVersion;
  /** Whether it comes from a channel that not everyone in the server can read, and they have not yet agreed to that. */
  readonly fromClosedChannel?: boolean;
}

/** Why somebody is asked before a note is saved. */
export type SaveQuestion =
  /** It comes from a channel that not everyone can read. */
  | { readonly kind: 'closed-channel' }
  /** The note they were editing is no longer there. */
  | { readonly kind: 'removed' }
  /** Somebody has changed the note they were editing. */
  | { readonly kind: 'changed'; readonly current: KnowledgeNote }
  /** Another note has the title. */
  | { readonly kind: 'taken'; readonly current: KnowledgeNote };

/** What became of a note that was to be saved. */
export type SaveOutcome =
  | { readonly kind: 'saved'; readonly note: KnowledgeNote; readonly isNew: boolean }
  /** Nothing is saved yet. `again` is what to save once they say yes. */
  | { readonly kind: 'asked'; readonly question: SaveQuestion; readonly again: SaveRequest };

/** What became of a note that was to be removed. One that was changed since it was shown stays. */
export type RemoveOutcome = 'removed' | 'gone' | 'changed';

/** What waits for the answer to a question that was asked back. */
export type WaitingChange =
  | { readonly kind: 'save'; readonly guildId: string; readonly request: SaveRequest }
  | { readonly kind: 'remove'; readonly guildId: string; readonly title: string; readonly note: NoteVersion };

function noteOf({ note }: IndexedNote): KnowledgeNote {
  return note;
}

/**
 * What the bot was told about a server by the people who may: its server notes. Everyone who may use the bot can learn
 * them. The model has no way to write one: a text in a chat could make it save something false for everyone.
 */
export class Knowledge {
  /** What was asked back, and what whoever answered is to be told. */
  readonly questions: OpenQuestions<WaitingChange, Reply>;
  /** The notes in memory. */
  private readonly shelf: NoteShelf;
  /** One change at a time: what is decided about the notes still holds when it is written. */
  private readonly inTurn: SerialQueue = serialQueue();

  /**
   * @param options The database, who may change the notes, and the clock.
   */
  constructor(
    /** The database, who may change the notes, and the clock. */
    private readonly options: KnowledgeOptions,
  ) {
    this.shelf = new NoteShelf(options.database);
    this.questions = new OpenQuestions(options.now);
  }

  /**
   * Lists the notes of a server.
   *
   * @param guildId The server.
   * @returns The notes, by title.
   */
  async list(guildId: string): Promise<KnowledgeNote[]> {
    return (await this.shelf.of(guildId)).map(noteOf);
  }

  /**
   * Finds a note by its title.
   *
   * @param guildId The server.
   * @param title The title, in any capitals.
   * @returns The note, or undefined.
   */
  async find(guildId: string, title: string): Promise<KnowledgeNote | undefined> {
    const wanted = titleKey(title);
    return (await this.list(guildId)).find((note: KnowledgeNote): boolean => titleKey(note.title) === wanted);
  }

  /**
   * Finds a note by its number.
   *
   * @param guildId The server.
   * @param id The number.
   * @returns The note, or undefined when that server has none of the number.
   */
  async get(guildId: string, id: number): Promise<KnowledgeNote | undefined> {
    return (await this.list(guildId)).find((note: KnowledgeNote): boolean => note.id === id);
  }

  /**
   * Finds the notes somebody may mean who is typing a title.
   *
   * @param guildId The server.
   * @param typed What they have typed.
   * @returns The notes, the likeliest first; all of them when nothing is typed yet.
   */
  async suggest(guildId: string, typed: string): Promise<KnowledgeNote[]> {
    return suggestNotes(await this.shelf.of(guildId), typed);
  }

  /**
   * Refuses when a server has as many notes as it may, so that nobody writes one that cannot be saved.
   *
   * @param guildId The server.
   * @returns Once it is clear that there is room for one more. Throws a {@link Refusal} otherwise.
   */
  async requireRoom(guildId: string): Promise<void> {
    if ((await this.shelf.of(guildId)).length < NOTE_LIMITS.perServer) return;
    throw new Refusal(
      `This server has ${NOTE_LIMITS.perServer} notes, and I keep no more. Remove one with /know remove, or change one with /know edit.`,
    );
  }

  /**
   * Saves a note, unless there is something its writer has to be asked first.
   *
   * @param actor Who saves it.
   * @param guildId The server.
   * @param request The note, and what they have agreed to.
   * @returns The note, or the question. Throws a {@link Refusal} for who may not, and for a note that cannot be.
   */
  save(actor: Actor, guildId: string, request: SaveRequest): Promise<SaveOutcome> {
    return this.inTurn(async (): Promise<SaveOutcome> => {
      this.options.access.require(actor, 'knowledge');
      const draft = checkedDraft(request);
      const notes = await this.list(guildId);
      const edited = notes.find(({ id }: KnowledgeNote): boolean => id === request.edits?.id);
      const holder = notes.find(
        (note: KnowledgeNote): boolean => note !== edited && titleKey(note.title) === titleKey(draft.title),
      );
      if (!edited && !holder) await this.requireRoom(guildId);

      const checked: SaveRequest = { ...request, ...draft };
      const ask = (question: SaveQuestion, agreed: Partial<SaveRequest>): SaveOutcome => ({
        kind: 'asked',
        question,
        again: { ...checked, ...agreed },
      });
      if (request.fromClosedChannel) return ask({ kind: 'closed-channel' }, { fromClosedChannel: false });
      if (edited && !isUnchanged(edited, request.edits)) {
        return ask({ kind: 'changed', current: edited }, { edits: versionOf(edited) });
      }
      if (holder && !isUnchanged(holder, request.replaces)) {
        return ask({ kind: 'taken', current: holder }, { replaces: versionOf(holder) });
      }
      // With another note in its title's place, replacing that one is what they were asked about.
      if (request.edits && !edited && !holder) return ask({ kind: 'removed' }, { edits: undefined });

      const note = await this.write(actor, guildId, draft, edited?.id);
      return { kind: 'saved', note, isNew: !edited && !holder };
    });
  }

  /**
   * Removes a note.
   *
   * @param actor Who removes it.
   * @param guildId The server.
   * @param seen The note as it was shown to them.
   * @returns What became of it. Throws a {@link Refusal} for who may not.
   */
  remove(actor: Actor, guildId: string, seen: NoteVersion): Promise<RemoveOutcome> {
    return this.inTurn(async (): Promise<RemoveOutcome> => {
      this.options.access.require(actor, 'knowledge');
      const note = await this.get(guildId, seen.id);
      if (!note) return 'gone';
      if (!isUnchanged(note, seen)) return 'changed';
      await this.shelf.change(guildId, (db: Prisma.TransactionClient): Promise<boolean> => {
        // The database can have been busy with something else for a while.
        this.options.access.require(actor, 'knowledge');
        return removeKnowledgeNote(db, { guildId, title: note.title });
      });
      return 'removed';
    });
  }

  /**
   * Gives what of a server's notes helps with a question.
   *
   * @param guildId The server.
   * @param question The question.
   * @param tokens The most estimated tokens the notes may take.
   * @returns The notes that fit the question, the best first and each as `title: text`, and a last line with the titles
   *   of the others if there is room. Empty for a server without notes.
   */
  async forPrompt(guildId: string, question: string, tokens: number): Promise<string> {
    const notes = await this.shelf.of(guildId);
    return notesForPrompt(rankNotes(notes, question), notes.map(noteOf), tokens);
  }

  /** Writes a note in place of the one it was made from, and of any other that has its title. */
  private write(actor: Actor, guildId: string, draft: NoteDraft, id: number | undefined): Promise<KnowledgeNote> {
    return this.shelf.change(guildId, async (db: Prisma.TransactionClient): Promise<KnowledgeNote> => {
      this.options.access.require(actor, 'knowledge');
      const note = { ...draft, guildId, authorId: actor.id, updatedAt: this.options.now() };
      return id === undefined ? saveKnowledgeNote(db, note) : changeKnowledgeNote(db, { ...note, id });
    });
  }
}
