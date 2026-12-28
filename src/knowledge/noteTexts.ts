import { closeCodeBlock } from '../discord/split';
import type { KnowledgeNote } from '../models/knowledgeNote';
import type { RemoveOutcome, SaveQuestion, SaveRequest } from './knowledge';
import { QUESTION_MINUTES } from './openQuestions';

/** What Discord would take for formatting, a mention or a link. */
const MARKDOWN = /[\\*_~`|<>[\]()#]/g;

/** What is said for a button that has nothing to do any more. */
export const TOO_LATE = `That was too long ago: I keep a question for ${QUESTION_MINUTES} minutes, and not over a restart. This press changed nothing. Start again with /know, or with Save as note in the menu of the message.`;

/** What is said to someone who presses a button that was made for somebody else. */
export const NOT_YOURS = 'I asked somebody else that. Use /know yourself.';

/** What is said when the answer to a question was no. */
export const NOTHING_CHANGED = 'All right, I changed nothing.';

/**
 * A title as Discord is to show it: letter by letter, whatever it is made of.
 *
 * @param title The title.
 * @returns It in the same letters, in bold.
 */
export function shownTitle(title: string): string {
  return `**${title.replace(MARKDOWN, '\\$&')}**`;
}

/** Who saved a note last, and when. */
function savedBy({ authorId, updatedAt }: KnowledgeNote): string {
  return `-# Last saved by <@${authorId}>, <t:${Math.floor(updatedAt / 1000)}:F>`;
}

/** A text as a quote that goes on to the end of the message, so that nothing in it passes for words of the bot. */
function quote(text: string): string {
  return `>>> ${closeCodeBlock(text)}`;
}

/**
 * Shows a note.
 *
 * @param note The note.
 * @returns Its title, who saved it last and when, and its text. It fits in one message.
 */
export function noteText(note: KnowledgeNote): string {
  return `${shownTitle(note.title)}\n${savedBy(note)}\n${quote(note.text)}`;
}

/**
 * Lists the notes of a server.
 *
 * @param notes The notes.
 * @returns Their titles, one on each line, or how to write the first one.
 */
export function listText(notes: readonly KnowledgeNote[]): string {
  if (!notes.length) return 'I have no notes about this server yet. Whoever may change them adds one with /know add.';
  const many = notes.length === 1 ? 'There is 1 note' : `There are ${notes.length} notes`;
  return [
    `${many} about this server. Ask me about any of them, or read one here.`,
    ...notes.map(({ title }: KnowledgeNote): string => `- ${shownTitle(title)}`),
  ].join('\n');
}

/**
 * Says that there is no note of a title.
 *
 * @param title What was asked for.
 * @param likely The note they may have meant, if there is one.
 * @returns The text.
 */
export function noSuchNote(title: string, likely: KnowledgeNote | undefined): string {
  const next = likely ? `Did you mean ${shownTitle(likely.title)}?` : '/know list shows all there are.';
  return `There is no note called ${shownTitle(title)}. ${next}`;
}

/**
 * Asks what has to be known before a note is saved.
 *
 * @param question Why it is asked.
 * @param request The note that is to be saved.
 * @returns The question. With a note that would be lost it shows what that one says.
 */
export function saveQuestionText(question: SaveQuestion, { title, edits }: SaveRequest): string {
  switch (question.kind) {
    case 'closed-channel':
      return `Not everyone in this server can read the channel this comes from. Once ${shownTitle(title)} is saved, everyone who may use me can learn what it says. Save it anyway?`;
    case 'removed':
      return `Somebody removed that note while you were writing. Save ${shownTitle(title)} as a new one?`;
    case 'changed':
      return `Somebody changed that note while you were writing. Replace what it says now with yours?\n${noteText(question.current)}`;
    case 'taken': {
      const also = edits ? ' The note you are editing takes its place.' : '';
      return `There already is a note with that title. Replace it with yours?${also}\n${noteText(question.current)}`;
    }
  }
}

/**
 * Says that a note is saved.
 *
 * @param note The note.
 * @param isNew Whether it took no other note's place.
 * @returns The text.
 */
export function savedText({ title }: KnowledgeNote, isNew: boolean): string {
  return isNew
    ? `Saved ${shownTitle(title)}. From now on I answer everyone from it.`
    : `Saved ${shownTitle(title)}. It takes the place of what was there before.`;
}

/**
 * Asks whether a note is to be removed.
 *
 * @param note The note.
 * @returns The question, with what the note says.
 */
export function removeQuestionText(note: KnowledgeNote): string {
  return `Remove this note? I cannot bring it back.\n${noteText(note)}`;
}

/**
 * Says what became of a note that was to be removed.
 *
 * @param outcome What became of it.
 * @param title The title it had.
 * @returns The text.
 */
export function removedText(outcome: RemoveOutcome, title: string): string {
  switch (outcome) {
    case 'removed':
      return `Removed ${shownTitle(title)}. I no longer answer from it.`;
    case 'gone':
      return `Somebody else has removed ${shownTitle(title)} already.`;
    case 'changed':
      return `Somebody changed ${shownTitle(title)} after I asked you, so I kept it. Look at it with /know show, and remove it again if you still want to.`;
  }
}
