import { LIMITS } from '../config';
import { type Context, estimateTokens, RefBook } from '../context';
import { chooseReplies, fitFiles, reservedFor } from '../context/prompt/budget';
import type { ContextInput } from '../context/prompt/input';
import { channelLabel } from '../context/prompt/material';
import { byTime, messageWriter } from '../context/prompt/messages';
import { describeFile, describeOccasion, describeQuestion } from '../context/prompt/sections';
import type { FileText } from '../files/fileReader';
import type { Picture, TextMessage } from '../llm/gateway';
import type { StoredMessage } from '../storage/messageStore';
import { aboutInstructions, type Speaker } from './instructions';
import type { DigestRequest } from './request';

/** What is asked when someone asks nothing: the menu alone says what they want. */
const EXPLAIN = 'Explain this message to me.';

/** What an answer about one message is written from. */
export interface AboutInput
  extends Pick<ContextInput, 'channelName' | 'now' | 'timeZone' | 'botId' | 'notes'>,
    DigestRequest,
    Speaker {
  /** The message. */
  readonly message: StoredMessage;
  /** What they ask about it; empty when they want it explained. */
  readonly question: string;
  /** The messages it replies to, oldest first. */
  readonly chain: readonly StoredMessage[];
  /** What was said right before it, oldest first. */
  readonly before: readonly StoredMessage[];
  /** What was said right after it, oldest first. */
  readonly after: readonly StoredMessage[];
  /** The texts of its files. */
  readonly texts: readonly FileText[];
  /** The pictures that came with it. */
  readonly pictures: readonly Picture[];
}

/** The prompt of an answer about one message. */
export interface AboutPrompt {
  /** What is sent to the model. */
  readonly messages: readonly TextMessage[];
  /** The messages it was given, by number. */
  readonly refs: Context['refs'];
}

/** Room for the headings, and for what the chat format adds to the texts. */
const OVERHEAD_TOKENS = 150;

/**
 * Writes the prompt of an answer about one message. The message comes first, then its files, then what it replies to,
 * and what was said around it gets the room that is left.
 *
 * @param input The message, what belongs to it and what is asked.
 * @returns The prompt.
 */
export function aboutPrompt(input: AboutInput): AboutPrompt {
  const { message, chain, texts, pictures, asker, channelName, channelId } = input;
  const label = channelLabel(channelName(channelId));
  const system = aboutInstructions(input);
  const head = describeOccasion({ ...input, askerName: asker.name }, label);
  const ask = describeQuestion(asker.name, input.question.trim() || EXPLAIN);

  let room = LIMITS.promptTokens - OVERHEAD_TOKENS;
  for (const text of [system, head, ask]) room -= estimateTokens(text);
  const roomForMessage = room - reservedFor(texts, room);
  const { write, cost } = messageWriter({ ...input, replyChain: [message] }, roomForMessage);
  room -= cost(message);
  const { files, left } = fitFiles(texts, room);
  room = left;

  /** Takes messages from the end of a list, as many as fit. */
  const take = (messages: readonly StoredMessage[], most: number): readonly StoredMessage[] => {
    const taken = chooseReplies(messages, most, cost);
    for (const one of taken) room -= cost(one);
    return taken;
  };
  const replied = take(chain, room);
  const isRepliedTo = new Set(replied.map(({ id }: StoredMessage): string => id));
  const isNew = ({ id }: StoredMessage): boolean => id !== message.id && !isRepliedTo.has(id);
  const before = take(input.before.filter(isNew), Math.floor(room / 2));
  // The nearest are the first ones here.
  const after = take(input.after.filter(isNew).toReversed(), room).toReversed();

  const book = new RefBook();
  for (const one of byTime([...replied, ...before, message, ...after])) book.number(one);
  const section = (heading: string, messages: readonly StoredMessage[]): string =>
    messages.length
      ? [heading, ...messages.map((one: StoredMessage): string => write(one, book.number(one)))].join('\n')
      : '';
  const user = [
    head,
    files.length && `Files sent with the message they ask about:\n${files.map(describeFile).join('\n')}`,
    section(`Said before it in ${label}, oldest first:`, before),
    section(`Said after it in ${label}, oldest first:`, after),
    section('It replies to:', replied),
    section('The message they ask about:', [message]),
    ask,
  ];
  return {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user.filter(Boolean).join('\n\n'), ...(pictures.length && { images: pictures }) },
    ],
    refs: book.messages,
  };
}
