import type { FileText } from '../../files/fileReader';
import { localTime } from '../../time/zone';
import { shortTime } from '../describeMessage';
import type { ContextInput } from './input';
import { continued, fenced, indented, oneLine, personName, quotedName } from './material';

/** Stands for a question without words, such as a bare mention or a picture alone. */
const NO_WORDS = '(no words, only a mention, with whatever came with it or was said just before)';

/** What is sent with a question, each as the model reads it. */
export interface Sections {
  /** When and where it is asked, and what the app has to say about the answer. */
  readonly head: string;
  /** What the bot was told about the server. */
  readonly serverNotes: string;
  /** What is noted about people. */
  readonly people: string;
  /** The files that came with the question. */
  readonly files: readonly string[];
  /** The messages a search found, oldest first. */
  readonly found: readonly string[];
  /** The channel the question is asked in, as the model reads it. */
  readonly channel: string;
  /** The latest messages of that channel, oldest first. */
  readonly latest: readonly string[];
  /** The messages the question replies to, oldest first. */
  readonly replied: readonly string[];
  /** The question. */
  readonly ask: string;
}

/**
 * Says when and where a question is asked, and what the model must know about this answer.
 *
 * @param input The question.
 * @param channel The channel it is asked in, as the model reads it.
 * @returns The lines.
 */
export function describeOccasion(
  { askerName, notes, now, timeZone = 'UTC' }: Pick<ContextInput, 'askerName' | 'notes' | 'now' | 'timeZone'>,
  channel: string,
): string {
  const at = now.getTime();
  return [
    `It is ${shortTime(at, timeZone)} for ${personName(askerName)}: ${localTime(at, timeZone)}. The messages below have their times in the same zone.`,
    `You are in ${channel}.`,
    ...notes.map((note: string): string => `Note: ${oneLine(note)}`),
  ].join('\n');
}

/**
 * The text of a file as the model reads it.
 *
 * @param file The file.
 * @returns Its name, whether something of it is missing, and its text between fences.
 */
export function describeFile({ name, text, cut }: FileText): string {
  return `${quotedName(name)}${cut ? ', not all of it' : ''}:\n${fenced(text)}`;
}

/**
 * The question as the model reads it.
 *
 * @param askerName The name of who asks.
 * @param question What they ask.
 * @returns Who asks what. Only the first line is not indented.
 */
export function describeQuestion(askerName: string, question: string): string {
  return `${personName(askerName)} asks you: ${continued(question.trim() || NO_WORDS)}`;
}

/**
 * Puts together what is sent with a question. A section that has nothing in it is left out.
 *
 * @param sections What there is.
 * @returns The message of the user, with the question at its end.
 */
export function userMessage({
  head,
  serverNotes,
  people,
  files,
  found,
  channel,
  latest,
  replied,
  ask,
}: Sections): string {
  return [
    head,
    serverNotes && `Server notes:\n${indented(serverNotes)}`,
    people && `Notes about people here, from what they wrote themselves:\n${indented(people)}`,
    files.length && `Files sent with the question:\n${files.join('\n')}`,
    found.length && `Search results, by a fuzzy search of the history (some may not fit):\n${found.join('\n')}`,
    latest.length && `Latest messages in ${channel}:\n${latest.join('\n')}`,
    replied.length && `The question is a reply to:\n${replied.join('\n')}`,
    ask,
  ]
    .filter(Boolean)
    .join('\n\n');
}
