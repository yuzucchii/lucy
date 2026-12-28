import type { TextMessage } from '../llm/gateway';
import type { StoredMessage } from '../storage/messageStore';
import { chooseHistory, chooseReplies, fitFiles, reservedFor } from './prompt/budget';
import type { ContextInput } from './prompt/input';
import { channelLabel, indented } from './prompt/material';
import { byTime, messageWriter } from './prompt/messages';
import { describeFile, describeOccasion, describeQuestion, userMessage } from './prompt/sections';
import { systemMessage } from './prompt/systemMessage';
import { RefBook } from './refBook';
import { cutEnd, estimateTokens } from './tokens';

export { type Abilities, abilityRules } from './prompt/abilities';
export type { ContextInput } from './prompt/input';

/** The prompt, and what its numbers stand for. */
export interface Context {
  /** What is sent to the model. */
  messages: TextMessage[];
  /** Numbers the messages it was given, and those that tools find for it later. */
  book: RefBook;
  /** The messages of the book, by the numbers under which the model can cite them. */
  refs: ReadonlyMap<number, StoredMessage>;
}

/** Room for the message overhead of the chat format and the section headings. */
const OVERHEAD_TOKENS = 100;

/** The question as it is asked, cut only when it takes more than half of the prompt, or a quarter where there is no room. */
function asked({ askerName, question, tokenBudget }: ContextInput, space: number): string {
  const most = Math.max(Math.floor(tokenBudget / 4), Math.min(space, Math.floor(tokenBudget / 2)));
  const describe = (text: string): string => describeQuestion(askerName, text);
  return describe(cutEnd(question, most, (text: string): number => estimateTokens(describe(text))));
}

/**
 * Builds the prompt for one question, within the token budget. The question, the messages it replies to and the files
 * sent with it come first; what is left goes to the history.
 *
 * @param input The question and what it may be answered from.
 * @returns The prompt and the messages it numbers.
 */
export function buildContext(input: ContextInput): Context {
  const { replyChain = [], files = [], serverNotes = '', people = '' } = input;
  const system = systemMessage(input);
  const channel = channelLabel(input.channelName(input.channelId));
  const head = describeOccasion(input, channel);
  let space = input.tokenBudget - OVERHEAD_TOKENS;
  for (const text of [system, head, channel, indented(serverNotes), indented(people)]) space -= estimateTokens(text);
  const ask = asked(input, space);
  space -= estimateTokens(ask);

  const roomForReplies = space - reservedFor(files, space);
  const { write, cost } = messageWriter(input, roomForReplies);
  const replied = chooseReplies(replyChain, roomForReplies, cost);
  for (const message of replied) space -= cost(message);
  const fitted = fitFiles(files, space);

  const repliedIds = new Set(replied.map((message: StoredMessage): string => message.id));
  const isNew = (message: StoredMessage): boolean => !repliedIds.has(message.id);
  const { latest, found } = chooseHistory({
    recent: input.recent.filter(isNew),
    searchHits: input.searchHits.filter(isNew),
    tokens: fitted.left,
    cost,
  });

  const book = new RefBook();
  // Numbered in the order in which they were written, whatever section they stand in.
  for (const message of byTime([...replied, ...latest, ...found])) book.number(message);
  const lines = (messages: readonly StoredMessage[]): string[] =>
    byTime(messages).map((message: StoredMessage): string => write(message, book.number(message)));
  const user = userMessage({
    head,
    serverNotes,
    people,
    files: fitted.files.map(describeFile),
    found: lines(found),
    channel,
    latest: lines(latest),
    replied: lines(replied),
    ask,
  });

  return {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user },
    ],
    book,
    refs: book.messages,
  };
}
