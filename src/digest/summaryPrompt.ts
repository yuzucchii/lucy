import type { ContextInput } from '../context/prompt/input';
import { channelLabel, personName } from '../context/prompt/material';
import { byTime, messageWriter } from '../context/prompt/messages';
import { describeOccasion, describeQuestion } from '../context/prompt/sections';
import { type Context, estimateTokens, RefBook } from '../context';
import type { TextMessage } from '../llm/gateway';
import type { StoredMessage } from '../storage/messageStore';
import { type Speaker, summaryInstructions } from './instructions';
import { DIGEST_LIMITS } from './limits';
import type { DigestRequest } from './request';

/** What a summary is written from. */
export interface SummaryInput
  extends Pick<ContextInput, 'channelName' | 'now' | 'timeZone' | 'botId'>,
    DigestRequest,
    Speaker {
  /** What was said, oldest first. */
  readonly messages: readonly StoredMessage[];
  /** Those of them that are news to whoever asks. */
  readonly news: readonly StoredMessage[];
  /** What they want to know. */
  readonly question: string;
}

/** The prompt of a summary. */
export interface SummaryPrompt {
  /** What is sent to the model. */
  readonly messages: readonly TextMessage[];
  /** The messages it was given, by number. */
  readonly refs: Context['refs'];
  /** The first message it was given when not all of them fit. */
  readonly beginsWith?: StoredMessage;
}

/** Room for what the chat format adds to the texts, and for the empty lines between them. */
const OVERHEAD_TOKENS = 100;

/** The messages of one channel under what stands above them. */
function sectionOf(label: string, count: number): string {
  return `Messages in ${label} (${count}), oldest first:`;
}

/** The marks in some messages that mean one person: mentions of them, of a role of theirs or of everybody. */
function marksOf({ id, roleIds }: DigestRequest['asker'], messages: readonly StoredMessage[]): string[] {
  const roles = new Set(roleIds);
  const found = messages.flatMap(({ content }: StoredMessage): string[] =>
    [...content.matchAll(/<@(!|&)?(\d+)>|@everyone|@here/g)]
      .filter(([mark, kind, marked]: RegExpExecArray): boolean => {
        if (!mark.startsWith('<')) return true;
        return kind === '&' ? roles.has(marked ?? '') : marked === id;
      })
      .map(([mark]: RegExpExecArray): string => mark),
  );
  return [...new Set(found)];
}

/**
 * Writes the prompt of a summary. When not everything fits, the latest messages are taken, without a gap.
 *
 * @param input What was said, and who wants to know.
 * @returns The prompt, and from where on it reads when that is not all.
 */
export function summaryPrompt(input: SummaryInput): SummaryPrompt {
  const { messages, news, asker, question, channelName, channelId } = input;
  const label = (id: string): string => channelLabel(channelName(id));
  const system = summaryInstructions(input);
  const head = describeOccasion({ ...input, askerName: asker.name, notes: [] }, label(channelId));
  const marks = marksOf(asker, messages);
  const meant = marks.length
    ? `In the messages, ${personName(asker.name)} is meant by ${marks.join(', ')} as well as by name.`
    : '';
  const ask = describeQuestion(asker.name, question);

  let room = DIGEST_LIMITS.promptTokens - OVERHEAD_TOKENS;
  for (const text of [system, head, meant, ask]) room -= estimateTokens(text);
  const { write, cost } = messageWriter(input, room);
  const byChannel = Map.groupBy(news, (message: StoredMessage): string => message.channelId);
  const newsIn = (id: string): number => byChannel.get(id)?.length ?? 0;
  const isOpen = new Set<string>();
  const taken: StoredMessage[] = [];
  for (const message of messages.toReversed()) {
    const { channelId: id } = message;
    const heading = isOpen.has(id) ? 0 : estimateTokens(sectionOf(label(id), messages.length)) + 1;
    room -= heading + cost(message);
    // Nothing before the first that does not fit is taken: a gap would tell another story.
    if (room < 0) break;
    isOpen.add(id);
    taken.unshift(message);
  }

  const book = new RefBook();
  for (const message of taken) book.number(message);
  const sections = [...new Set(messages.map((message: StoredMessage): string => message.channelId))]
    .filter((id: string): boolean => isOpen.has(id))
    // Those with most news come first.
    .sort((a: string, b: string): number => newsIn(b) - newsIn(a))
    .map((id: string): string => {
      const said = byTime(taken.filter((message: StoredMessage): boolean => message.channelId === id));
      const lines = said.map((message: StoredMessage): string => write(message, book.number(message)));
      return [sectionOf(label(id), said.length), ...lines].join('\n');
    });
  return {
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: [[head, meant].filter(Boolean).join('\n'), ...sections, ask].join('\n\n') },
    ],
    refs: book.messages,
    beginsWith: taken.length < messages.length ? taken[0] : undefined,
  };
}
