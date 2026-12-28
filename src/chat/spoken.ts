import type { Answer } from '../answer';
import type { Reply } from '../discord/reply';
import { DISCORD_MESSAGE_LIMIT } from '../discord/split';
import type { IncomingFile, VoiceReader } from '../files';
import { Refusal } from '../refusal';
import { untilStopped } from '../tools/untilStopped';
import type { ChatDependencies } from './dependencies';
import { HearingError } from './failureMessage';
import type { Invocation } from './invocation';
import { plainAnswer } from './plainAnswer';
import { stoppedNote } from './unfinishedNote';

/** What whoever asked is told of while a voice message is turned into text. */
const LISTENING = 'listening';

const NOT_LISTENING = 'I cannot listen to voice messages here. Write it to me instead.';

/** The most characters of the small print that says what was understood, before markup in it is escaped. */
const MOST_CHARS = 200;

/** What in a text Discord would read as something else than the text. */
const MARKUP = /[\\*_~`|[\]<>]/g;

/** What a question says once its voice messages were heard. */
interface Heard {
  /** The question, typed and spoken parts line by line. */
  readonly question: string;
  /** What was understood of the voice messages, on one line. */
  readonly understood: string;
}

/** Turns a voice message into text, for as long as that is wanted. */
async function wordsOf(voice: VoiceReader, file: IncomingFile, signal: AbortSignal | undefined): Promise<string> {
  try {
    return await untilStopped(voice.hear(file, signal), signal);
  } catch (error) {
    if (error instanceof Refusal || signal?.aborted) throw error;
    throw new HearingError(error);
  }
}

/** Marks a line as small print. */
const small = (line: string): string => `-# ${line}`;

/** Quotes what was understood, so short that it fits as small print. */
function quoted(words: string): string {
  const quote = (text: string): string => `🎙 “${text}”`;
  const said = words.replace(/\s+/g, ' ');
  const room = MOST_CHARS - small(quote('')).length;
  const shown = said.length > room ? `${said.slice(0, room - 1).toWellFormed()}…` : said;
  return quote(shown.replace(MARKUP, '\\$&'));
}

/** Hears the voice messages of a question, one after the other: after one that cannot be heard no other is paid for. */
async function hear(
  { access, voice }: Pick<ChatDependencies, 'access' | 'voice'>,
  { asker, spoken = [], onStatus, signal }: Invocation,
): Promise<Heard> {
  if (!voice) throw new Refusal(NOT_LISTENING);
  const parts: string[] = [];
  const heard: string[] = [];
  for (const part of spoken) {
    if (typeof part === 'string') {
      parts.push(part);
      continue;
    }
    access.require(asker, 'files');
    onStatus?.(LISTENING);
    const words = await wordsOf(voice, part, signal);
    parts.push(words);
    heard.push(words);
  }
  return { question: parts.join('\n'), understood: quoted(heard.join(' ')) };
}

/** Puts a line above an answer: into its first message, or into one of its own when that has no room. */
function withLineAbove({ replies, reactions }: Answer, line: string): Answer {
  const [first, ...others] = replies;
  // A reaction that says it all needs no message.
  if (!first) return { replies, reactions };
  const together: Reply = { ...first, content: `${line}\n${first.content}` };
  if (together.content.length <= DISCORD_MESSAGE_LIMIT) return { replies: [together, ...others], reactions };
  return { replies: [...plainAnswer(line).replies, ...replies], reactions };
}

/**
 * Answers a question that was spoken, in whole or in part, as if it had been typed. What was understood stands above
 * the answer, also while that is written.
 *
 * @param dependencies What turns speech into text, and who may have that done.
 * @param invocation The question, with what is `spoken` of it.
 * @param answer Answers the question once it is all text.
 * @returns The answer, or why the voice message was not heard. Rejects with a {@link HearingError} when that failed.
 */
export async function answerSpoken(
  dependencies: Pick<ChatDependencies, 'access' | 'voice'>,
  invocation: Invocation,
  answer: (invocation: Invocation) => Promise<Answer>,
): Promise<Answer> {
  const { asker, onText, onStatus, signal } = invocation;
  let heard: Heard;
  try {
    heard = await hear(dependencies, invocation);
  } catch (error) {
    if (signal?.aborted) return plainAnswer(stoppedNote([]));
    if (error instanceof Refusal) return plainAnswer(error.message);
    throw error;
  }
  // Listening takes a while. For someone who may no longer chat nothing more is done.
  if (!dependencies.access.can(asker, 'chat')) return { replies: [], reactions: [] };
  const { question, understood } = heard;
  // In place of the status before it, which no longer holds. A status is shown as small print by itself.
  onStatus?.(understood);
  const line = small(understood);
  const written = onText && ((text: string): void => onText(text && `${line}\n${text}`));
  return withLineAbove(await answer({ ...invocation, question, spoken: undefined, onText: written }), line);
}
