import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { KnowledgeNote } from '../models/knowledgeNote';
import { Refusal } from '../refusal';

/** How much there may be of the server notes. */
export const NOTE_LIMITS = {
  /** Characters of a title. */
  titleChars: 80,
  /** Characters of a text: with its title and who saved it, a note still fits in one message. */
  textChars: 1500,
  /** Notes of one server. */
  perServer: 100,
} as const;

/** What someone wants a note to say. */
export interface NoteDraft {
  /** What it is found by. */
  readonly title: string;
  /** What it says. */
  readonly text: string;
}

/** A note as someone has seen it. */
export interface NoteVersion {
  /** The number of the note. */
  readonly id: number;
  /** Stands for what it said. */
  readonly print: string;
}

/** Marks that nobody sees and that would make two titles look the same. Those that join emoji and letters are kept. */
const UNSEEN = /[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
/** Something that can be seen. */
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;

/** Enough of a hash to tell what a note said from what it says now. */
const PRINT_CHARS = 16;

/** Says that a part of a note is too long, and by how much. */
function tooLong(part: string, most: number): (issue: { input?: unknown }) => string {
  return ({ input }: { input?: unknown }): string => {
    const has = typeof input === 'string' ? ` This one has ${input.length.toLocaleString('en')}.` : '';
    return `The ${part} of a note may have at most ${most.toLocaleString('en')} characters.${has}`;
  };
}

/**
 * Writes a title the way it is kept: on one line, without what cannot be seen, and in one form where Unicode has two.
 *
 * @param title What was typed.
 * @returns The title.
 */
export function cleanTitle(title: string): string {
  return title.replace(UNSEEN, '').normalize('NFC').replace(/[\s\p{Cc}]+/gu, ' ').trim();
}

/**
 * What two titles have in common that count as the same.
 *
 * @param title A title, clean or not.
 * @returns The title without its capitals.
 */
export function titleKey(title: string): string {
  return cleanTitle(title).toLowerCase();
}

const draftSchema = z.object({
  title: z
    .string()
    .transform(cleanTitle)
    .pipe(
      z
        .string()
        .regex(VISIBLE, 'A note needs a title.')
        .max(NOTE_LIMITS.titleChars, { error: tooLong('title', NOTE_LIMITS.titleChars) }),
    ),
  text: z
    .string()
    .transform((text: string): string => text.replace(/\r\n?/g, '\n').trim())
    .pipe(
      z
        .string()
        .regex(VISIBLE, 'A note needs a text.')
        .max(NOTE_LIMITS.textChars, { error: tooLong('text', NOTE_LIMITS.textChars) }),
    ),
});

/**
 * Checks what someone wants a note to say.
 *
 * @param draft The title and the text as they were typed.
 * @returns Them as they are kept. Throws a {@link Refusal} when there can be no such note.
 */
export function checkedDraft(draft: NoteDraft): NoteDraft {
  const checked = draftSchema.safeParse(draft);
  if (checked.success) return checked.data;
  throw new Refusal(checked.error.issues.map(({ message }: z.core.$ZodIssue): string => message).join('\n'));
}

/**
 * Remembers what a note says, to notice later that somebody has changed it.
 *
 * @param note The note.
 * @returns Its version.
 */
export function versionOf({ id, title, text }: KnowledgeNote): NoteVersion {
  const print = createHash('sha256').update(JSON.stringify([title, text])).digest('hex').slice(0, PRINT_CHARS);
  return { id, print };
}

/**
 * Says whether a note still says what it said.
 *
 * @param note The note as it is now.
 * @param seen The version someone has seen; undefined for someone who has seen none.
 * @returns Whether it is the same note with the same words.
 */
export function isUnchanged(note: KnowledgeNote, seen: NoteVersion | undefined): boolean {
  const { id, print } = versionOf(note);
  return seen !== undefined && seen.id === id && seen.print === print;
}
