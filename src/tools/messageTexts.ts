import { LIMITS } from '../config';
import { describeMessage } from '../context/describeMessage';
import { channelLabel, personName } from '../context/prompt/material';
import { cutMiddle, estimateTokens } from '../context/tokens';
import { excerpt } from '../discord/split';
import type { MessageAuthor, StoredMessage } from '../storage/messageStore';
import { timeOf } from '../storage/snowflake';
import { localTime } from '../time/zone';
import type { ToolScope } from './tool';

/** A channel the asker can read. */
export interface NamedChannel {
  /** The channel or thread. */
  readonly id: string;
  /** The name under which it is shown to the model. */
  readonly name: string;
}

/** Messages as the model reads them, and what the sentences around them can name. */
export interface Listing {
  /** One line for each, with its number, and more for a text of several lines. */
  readonly text: string;
  /** The messages that are in it, oldest first. */
  readonly shown: readonly StoredMessage[];
  /** The number of the oldest of them, such as `#4`. */
  readonly first: string;
  /** The number of the newest of them. */
  readonly last: string;
}

/** A number that is as long as the longest: which one a message gets is known once all are chosen. */
const ANY_REF = 999;
/** Stands for a listing before there is one: no result says more about what is missing than one that shows nothing. */
const NOTHING_SHOWN: Listing = { text: '', shown: [], first: `#${ANY_REF}`, last: `#${ANY_REF}` };
/** So many messages find room, however long their texts are: those are cut for it. */
const ALWAYS_SHOWN = 4;
/** With less room than this for each, fewer are shown: a message is of no use without some of its words. */
const LEAST_MESSAGE_TOKENS = 60;
/** The most people or channels of one name that are listed. */
const MOST_NAMED = 10;

/**
 * Writes messages down for the model and numbers them. When they do not all find room, those that matter least are left
 * out, so that none is lost in the middle.
 *
 * @param found The messages, those that matter most first.
 * @param scope What the tool is used for, and the room there is for its result.
 * @param around Puts the sentences of the result around the messages. Asked before as well, for what they take.
 * @returns The result, with the messages that found room, oldest first.
 */
export async function listMessages(
  found: readonly StoredMessage[],
  { refs, channelName, botId, timeZone, room = LIMITS.tokensPerToolResult }: ToolScope,
  around: (listing: Listing) => string,
): Promise<string> {
  const names = new Map<string, string>();
  for (const id of new Set(found.map(({ channelId }: StoredMessage): string => channelId))) {
    names.set(id, await channelName(id));
  }
  // One token here and one of each message are for the line breaks.
  const space = room - estimateTokens(around(NOTHING_SHOWN)) - 1;
  const always = Math.min(found.length, ALWAYS_SHOWN, Math.floor(space / LEAST_MESSAGE_TOKENS));
  const most = Math.floor(space / Math.max(always, 1)) - 1;
  const describe = (message: StoredMessage, ref: number): string => {
    const channel = names.get(message.channelId) ?? message.channelId;
    const line = (shorten: (text: string) => string): string =>
      describeMessage(message, ref, channel, { botId, timeZone, shorten });
    return line((text: string): string =>
      cutMiddle(text, most, (cut: string): number => estimateTokens(line((): string => cut))),
    );
  };

  const shown: StoredMessage[] = [];
  let left = space;
  for (const message of found) {
    left -= estimateTokens(describe(message, ANY_REF)) + 1;
    // Nothing after the first that finds no room is taken: what is shown of a conversation has no gaps.
    if (left < 0 && shown.length) break;
    shown.push(message);
  }
  shown.sort((a: StoredMessage, b: StoredMessage): number => (BigInt(a.id) < BigInt(b.id) ? -1 : 1));
  const text = shown.map((message: StoredMessage): string => describe(message, refs.number(message))).join('\n');
  const numberOf = (message: StoredMessage): string => `#${refs.number(message)}`;
  return around({ text, shown, first: numberOf(shown[0]), last: numberOf(shown[shown.length - 1]) });
}

/**
 * Says that nobody has a name. It is said in the same words of someone who only wrote where the asker cannot read.
 *
 * @param typed The name.
 * @returns The sentence.
 */
export function nobodyCalled(typed: string): string {
  return `Nobody called “${excerpt(typed)}” wrote anything the person asking can read. Use a name as it stands in front of the messages.`;
}

/**
 * Says that no channel has a name. It is said in the same words of a channel the asker cannot read.
 *
 * @param typed The name.
 * @returns The sentence.
 */
export function noChannelCalled(typed: string): string {
  return `There is no channel called “${excerpt(typed)}” with messages the person asking can read.`;
}

/**
 * Says that no message has a number.
 *
 * @param typed The number as it was written.
 * @returns The sentence.
 */
export function noMessageNumbered(typed: string): string {
  return `You were shown no message with the number ${excerpt(typed)}. Use a number such as #4 that stands in front of one.`;
}

/** A list of which only the start is given when it is long. */
function shortList(lines: readonly string[]): string {
  const rest = lines.length - MOST_NAMED;
  return [...lines.slice(0, MOST_NAMED), ...(rest > 0 ? [`and ${rest} more`] : [])]
    .map((line: string): string => `- ${line}`)
    .join('\n');
}

/**
 * Asks the model which of several people it means.
 *
 * @param typed The name that fits all of them.
 * @param authors The people.
 * @param scope What the tool is used for.
 * @returns The question, with what tells them apart.
 */
export function severalPeople(
  typed: string,
  authors: readonly MessageAuthor[],
  { asker, botId, timeZone }: ToolScope,
): string {
  const lines = authors.map(({ id, names, latestId }: MessageAuthor): string => {
    const whose = id === asker.id ? ' (the person asking)' : id === botId ? ' (you)' : '';
    return `${names.slice(0, 3).map(personName).join(' / ')}${whose}, id ${id}, wrote last on ${localTime(timeOf(latestId), timeZone)}`;
  });
  return `“${excerpt(typed)}” fits several people. Ask again with the id of the one you mean:\n${shortList(lines)}`;
}

/**
 * Asks the model which of several channels it means.
 *
 * @param typed The name that fits all of them.
 * @param channels The channels.
 * @returns The question, with what tells them apart.
 */
export function severalChannels(typed: string, channels: readonly NamedChannel[]): string {
  const lines = channels.map(({ id, name }: NamedChannel): string => `${channelLabel(name)}, id ${id}`);
  return `“${excerpt(typed)}” fits several channels. Ask again with the id of the one you mean:\n${shortList(lines)}`;
}

/** A channel as it was named by the model, for people to read. */
function typedChannel(typed: string): string {
  if (/^\d{15,20}$/.test(typed)) return `<#${typed}>`;
  return typed.startsWith('<#') ? typed : `#${excerpt(typed.replace(/^#/, ''))}`;
}

/**
 * Says what `search_messages` is doing.
 *
 * @param input What it was asked for.
 * @returns The line people see meanwhile.
 */
export function searchStatus(input: { query?: string; from?: string; in?: string }): string {
  if (input.query) return `searching the messages for “${excerpt(input.query)}”`;
  const from = input.from ? ` from ${excerpt(input.from)}` : '';
  return `looking through the messages${from}${input.in ? ` in ${typedChannel(input.in)}` : ''}`;
}

/**
 * Says what `read_messages` is doing.
 *
 * @param input What it was asked for.
 * @returns The line people see meanwhile.
 */
export function readStatus(input: { around?: string | number; in?: string }): string {
  if (input.around !== undefined) return 'reading what was said around a message';
  return input.in ? `reading what was said in ${typedChannel(input.in)}` : 'reading what was said here';
}
