import type { KnowledgeNote } from '../models/knowledgeNote';
import { editDistance, normalize, tokenize } from '../search/text';
import { canName, isCommon } from './commonWords';

/** A note with its words, so that a question need not take it apart again. */
export interface IndexedNote {
  /** The note. */
  readonly note: KnowledgeNote;
  /** The words of its title that say something. */
  readonly title: ReadonlySet<string>;
  /** The words of its text that say something. */
  readonly text: ReadonlySet<string>;
  /** All words of a title that has none but common ones, such as "Server"; none for any other. */
  readonly commonTitle: readonly string[];
  /** The common words of its title by which a question may still mean it, such as "chat" in "Chat rules". */
  readonly commonNames: ReadonlySet<string>;
}

/** A word of the title says more about what a note is for than one of its text. */
const TITLE_WEIGHT = 3;
/** Another form of a word counts less than the same word. */
const FORM_WEIGHT = 0.8;
/** A word that is only nearly the same can be another one, so it counts less still. */
const TYPO_WEIGHT = 0.6;
/** A common word of a title says little, so three of them count less than one word of a text that says something. */
const COMMON_NAME_WEIGHT = 0.3;
/** Shorter words are the beginning of too many others: "car" is no form of "carer". */
const MIN_STEM_LENGTH = 4;
/** What makes another form of an English word when it stands at its end. */
const ENDING = /^(?:s|es|ed|ers?|ings?)$/;
/** Words shorter than this have too many neighbours for a typo to be told from another word. */
const MIN_TYPO_LENGTH = 5;

/** The words of a text that say something, each once. */
function tellingWords(words: readonly string[]): Set<string> {
  return new Set(words.filter((word: string): boolean => !isCommon(word)));
}

/**
 * Takes a note apart.
 *
 * @param note The note.
 * @returns It with its words.
 */
export function indexNote(note: KnowledgeNote): IndexedNote {
  const titleWords = tokenize(note.title);
  const title = tellingWords(titleWords);
  return {
    note,
    title,
    text: tellingWords(tokenize(note.text)),
    commonTitle: title.size ? [] : titleWords,
    commonNames: new Set(titleWords.filter((word: string): boolean => isCommon(word) && canName(word))),
  };
}

/** Whether two different words can be one typo apart, from their ends: quicker than counting the edits of thousands. */
function areAlike(a: string, b: string): boolean {
  const longer = Math.max(a.length, b.length);
  if (longer < MIN_TYPO_LENGTH || Math.abs(a.length - b.length) > 1) return false;
  const shorter = Math.min(a.length, b.length);
  let start = 0;
  while (start < shorter && a[start] === b[start]) start++;
  let end = 0;
  while (end < shorter - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  // A swap of two neighbours leaves two characters out.
  return start + end >= longer - 2;
}

/** Whether two different words are forms of one, such as "park" and "parking": the longer one only adds an ending. */
function areForms(a: string, b: string): boolean {
  const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
  return shorter.length >= MIN_STEM_LENGTH && longer.startsWith(shorter) && ENDING.test(longer.slice(shorter.length));
}

/** How well a set of words has a word: 1 for the word itself, less for another form or one with a typo, 0 for none. */
function closeness(word: string, words: ReadonlySet<string>): number {
  if (words.has(word)) return 1;
  // Another number is no typo, and a number has no other forms.
  if (word.length < Math.min(MIN_STEM_LENGTH, MIN_TYPO_LENGTH - 1) || /\p{N}/u.test(word)) return 0;
  let best = 0;
  for (const candidate of words) {
    if (areForms(word, candidate)) return FORM_WEIGHT;
    if (!best && areAlike(word, candidate) && editDistance(word, candidate) === 1 && !/\p{N}/u.test(candidate)) {
      best = TYPO_WEIGHT;
    }
  }
  return best;
}

/** Whether some words stand in a text one after the other. */
function hasPhrase(words: readonly string[], phrase: readonly string[]): boolean {
  return (
    phrase.length > 0 &&
    words.some((_: string, at: number): boolean =>
      phrase.every((word: string, i: number): boolean => words[at + i] === word),
    )
  );
}

/**
 * Finds the notes that fit a question. A word counts the more, the fewer notes have it. A common word counts, a little,
 * only where a title has it.
 *
 * @param notes The notes of a server.
 * @param question The question.
 * @returns Those that have something of it, the best first.
 */
export function rankNotes(notes: readonly IndexedNote[], question: string): KnowledgeNote[] {
  const asked = tokenize(question);
  const scores = notes.map(({ commonTitle }: IndexedNote): number =>
    hasPhrase(asked, commonTitle) ? Math.log(1 + notes.length) : 0,
  );
  const inTitle = notes.map((): number => 0);
  for (const word of new Set(asked)) {
    const saysLittle = isCommon(word);
    const found = notes.map(({ title, text, commonNames }: IndexedNote, i: number): number => {
      if (saysLittle) return commonNames.has(word) ? COMMON_NAME_WEIGHT : 0;
      const named = closeness(word, title);
      inTitle[i] += named;
      return TITLE_WEIGHT * named + closeness(word, text);
    });
    // A common word that only one title has tells no more than one that they all have.
    const having = saysLittle ? notes.length : found.filter(Boolean).length;
    found.forEach((value: number, i: number): void => {
      if (value) scores[i] += value * Math.log(1 + notes.length / having);
    });
  }
  return notes
    .map(({ note, title }: IndexedNote, i: number): { note: KnowledgeNote; score: number } => ({
      note,
      // Of two notes with the same words, the one whose whole title was named is meant.
      score: scores[i] * (1 + inTitle[i] / Math.max(1, title.size)),
    }))
    .filter(({ score }: { score: number }): boolean => score > 0)
    .sort((a: { score: number }, b: { score: number }): number => b.score - a.score)
    .map(({ note }: { note: KnowledgeNote }): KnowledgeNote => note);
}

/**
 * Finds the notes somebody may mean who is typing a title.
 *
 * @param notes The notes of a server.
 * @param typed What they have typed so far.
 * @returns Those whose title begins with it, then those that have it further on, then those with words like it. All of
 *   them when nothing is typed yet.
 */
export function suggestNotes(notes: readonly IndexedNote[], typed: string): KnowledgeNote[] {
  const wanted = normalize(typed.trim());
  const having = (isMeant: (title: string) => boolean): KnowledgeNote[] =>
    notes.flatMap(({ note }: IndexedNote): KnowledgeNote[] => (isMeant(normalize(note.title)) ? [note] : []));
  const beginning = having((title: string): boolean => title.startsWith(wanted));
  const containing = having((title: string): boolean => title.includes(wanted));
  return [...new Set([...beginning, ...containing, ...rankNotes(notes, typed)])];
}
