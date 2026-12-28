import { z } from 'zod';
import { channelLabel, personName } from '../context/prompt/material';
import { Refusal } from '../refusal';
import type { MessageSearch, SearchHit } from '../search/messageSearch';
import { findByName } from '../search/names';
import { tokenize } from '../search/text';
import type { MessageAuthor, MessageStore, StoredMessage } from '../storage/messageStore';
import { idAt } from '../storage/snowflake';
import { parsePast } from '../time/past';
import { localTime } from '../time/zone';
import {
  type Listing,
  listMessages,
  type NamedChannel,
  nobodyCalled,
  noChannelCalled,
  noMessageNumbered,
  readStatus,
  searchStatus,
  severalChannels,
  severalPeople,
} from './messageTexts';
import { defineTool, type OwnTool, type ToolScope } from './tool';

/** What the message tools work with. */
export interface MessageToolOptions {
  /** The stored messages. */
  readonly store: MessageStore;
  /** Finds stored messages that match a text. */
  readonly search: MessageSearch;
  /** The clock, in milliseconds; the system's when absent. */
  readonly now?: () => number;
}

/** One end of a stretch of time. */
interface Bound {
  /** Only messages on the inner side of this id are in the stretch. */
  id: string;
  /** How it is said, such as `since Thursday, 24 December 2026, 00:00 (Europe/Berlin)`. */
  words: string;
  /** The channel of the message that it is, if it is one. */
  channelId?: string;
  /** What the model must know about how its time was read. */
  note?: string;
}

/** The number of a message as the model may write it: `[#4]`, `#4`, `[[4]]` or `4`. */
const REF = /^\[{0,2}(#?)(\d{1,9})\]{0,2}$/;
/** The bot itself, as it is called in front of its messages. */
const SELF = /^@?you$/i;
/** A mention of a person or a channel, or an id alone. */
const PERSON_ID = /^(?:<@!?(\d+)>|(\d{15,20}))$/;
const CHANNEL_ID = /^(?:<#(\d+)>|(\d{15,20}))$/;

/** An argument that may be left out. Models also leave one out by writing nothing in it. */
const optionalText = z
  .string()
  .max(300)
  .transform((text: string): string | undefined => text.trim() || undefined)
  .optional();

const TIMES = '`2026-12-24`, `2026-12-24 18:30`, `yesterday`, `last monday`, `2 weeks ago`, `3h`, or the number of a message, `#4`';
const afterField = optionalText.describe(`Only messages since then: ${TIMES}. A day counts from its first minute.`);
const beforeField = optionalText.describe('Only messages before then, written like after. A day itself is left out.');

const searchInput = z.strictObject({
  query: optionalText.describe('The words to look for. Typos do not matter. Put a phrase in double quotes.'),
  from: optionalText.describe(
    'Only messages of this person: their name as it stands in front of messages, `you` for your own, a mention or an id.',
  ),
  in: optionalText.describe('Only messages in this channel: its name, a mention or an id. Left out: in all channels.'),
  after: afterField,
  before: beforeField,
  limit: z.int().min(1).max(25).default(10).describe('The most messages to give.'),
});

const readInput = z.strictObject({
  around: z
    .union([z.int().positive(), optionalText])
    .optional()
    .describe('The number of a message you were shown: gives what was said before and after it. Use it alone.'),
  in: optionalText.describe('The channel to read: its name, a mention or an id. Left out: the one you are asked in.'),
  after: afterField.describe(`Read on from here: ${TIMES}.`),
  before: beforeField.describe('Read what was said last before here, written like after.'),
  count: z.int().min(1).max(40).default(15).describe('The most messages to give.'),
});

/** Looks up the message that has a number, if the asker may read it still. */
function numbered(typed: string, { refs, readable }: ToolScope): StoredMessage | undefined {
  const message = refs.get(Number(REF.exec(typed)?.[2]));
  return message && readable.has(message.channelId) ? message : undefined;
}

/** Reads one end of a stretch: the number of a message, or a time in the asker's zone. */
function boundOf(field: 'after' | 'before', typed: string, scope: ToolScope, now: number): Bound {
  const message = numbered(typed, scope);
  if (message) {
    return { id: message.id, words: `${field} [#${scope.refs.number(message)}]`, channelId: message.channelId };
  }
  if (REF.exec(typed)?.[1]) throw new Refusal(noMessageNumbered(typed));
  const moment = parsePast(typed, { now, zone: scope.timeZone });
  if ('problem' in moment) throw new Refusal(`${field}: ${moment.problem}`);
  const { at, note } = moment;
  const first = BigInt(idAt(at));
  const time = localTime(at, scope.timeZone);
  if (field === 'before') return { id: first.toString(), words: `before ${time}`, note };
  // What was written at that very moment is part of it.
  return { id: (first > 0n ? first - 1n : first).toString(), words: `since ${time}`, note };
}

/** Finds the person the model means among those who wrote what the asker can read. */
async function personOf(typed: string, scope: ToolScope, store: MessageStore): Promise<MessageAuthor> {
  const authors = await store.authorsIn([...scope.readable]);
  const [, mentioned, written = mentioned] = PERSON_ID.exec(typed) ?? [];
  const id = SELF.test(typed) ? scope.botId : written;
  const named = authors.filter((author: MessageAuthor): boolean => author.id === id);
  const found = named.length
    ? named
    : findByName(typed.replace(/^@/, ''), authors, ({ names }: MessageAuthor): readonly string[] => names);
  if (found.length > 1) throw new Refusal(severalPeople(typed, found, scope));
  const [person] = found;
  if (!person) throw new Refusal(nobodyCalled(typed));
  return person;
}

/** Finds the channel the model means among those the asker can read. */
async function channelOf(typed: string, { readable, channelName }: ToolScope): Promise<NamedChannel> {
  const [, mentioned, id = mentioned] = CHANNEL_ID.exec(typed) ?? [];
  if (id && readable.has(id)) return { id, name: await channelName(id) };
  const channels = await Promise.all(
    [...readable].map(async (channelId: string): Promise<NamedChannel> => ({ id: channelId, name: await channelName(channelId) })),
  );
  // One whose name is not known goes by its id.
  const found = findByName(typed.replace(/^#/, ''), channels, (channel: NamedChannel): readonly string[] =>
    channel.name === channel.id ? [] : [channel.name],
  );
  if (found.length > 1) throw new Refusal(severalChannels(typed, found));
  const [channel] = found;
  if (!channel) throw new Refusal(noChannelCalled(typed));
  return channel;
}

/** Reads both ends of a stretch, which have to be in order. */
function stretchOf(
  { after, before }: { after?: string; before?: string },
  scope: ToolScope,
  now: number,
): { since?: Bound; until?: Bound } {
  const since = after === undefined ? undefined : boundOf('after', after, scope, now);
  const until = before === undefined ? undefined : boundOf('before', before, scope, now);
  if (since && until && BigInt(until.id) < BigInt(since.id)) {
    throw new Refusal('after is later than before, so nothing can be between them. Swap them.');
  }
  return { since, until };
}

function countOf({ length }: readonly StoredMessage[]): string {
  return length === 1 ? '1 message' : `${length} messages`;
}

/** The parts of a result, each on a line of its own, without those that say nothing. */
function lines(...parts: readonly (string | false | undefined)[]): string {
  return parts.filter(Boolean).join('\n');
}

async function searchMessages(
  input: z.output<typeof searchInput>,
  scope: ToolScope,
  { store, search, now = Date.now }: MessageToolOptions,
): Promise<string> {
  const { query, from, in: channelName, after, before, limit } = input;
  if ([query, from, channelName, after, before].every((given: string | undefined): boolean => given === undefined)) {
    throw new Refusal('Say what to look for: give at least one of query, from, in, after and before.');
  }
  if (query !== undefined && !tokenize(query).length) {
    throw new Refusal('There is no word in query, and only words can be searched for. Leave it out to search without words.');
  }
  const { since, until } = stretchOf({ after, before }, scope, now());
  const person = from === undefined ? undefined : await personOf(from, scope, store);
  const channel = channelName === undefined ? undefined : await channelOf(channelName, scope);

  const filter = {
    channelIds: channel ? [channel.id] : [...scope.readable],
    authorIds: person && [person.id],
    afterId: since?.id,
    beforeId: until?.id,
    excludeIds: scope.messageId === undefined ? [] : [scope.messageId],
    // One more than is shown tells whether there are more.
    limit: limit + 1,
  };
  const found =
    query === undefined
      ? (await store.list(filter)).reverse()
      : (await search.search({ ...filter, guildId: scope.guildId, query })).map((hit: SearchHit) => hit.message);

  const wanted = [
    query !== undefined && `matching “${query}”`,
    person && `from ${person.id === scope.botId ? 'you' : personName(person.names[0])}`,
    channel && `in ${channelLabel(channel.name)}`,
    since?.words,
    until?.words,
  ]
    .filter(Boolean)
    .join(' ');
  if (!found.length) {
    return lines(`Nothing was found. I looked for messages ${wanted}.`, since?.note, until?.note, 'Try other words or fewer filters.');
  }
  return listMessages(found.slice(0, limit), scope, ({ text, shown, first }: Listing): string => {
    const more =
      query === undefined
        ? `There are more. For the ones before these, ask again with before "${first}".`
        : 'More messages match than these, which fit best. To see others, narrow it down by person, channel or time.';
    return lines(
      `Found ${countOf(shown)} ${wanted}, oldest first:`,
      text,
      found.length > shown.length && more,
      since?.note,
      until?.note,
    );
  });
}

/** Puts what was said on both sides of a message in the order of its distance from it. */
function nearestFirst(earlier: readonly StoredMessage[], later: readonly StoredMessage[]): StoredMessage[] {
  const pairs = Array.from({ length: Math.max(earlier.length, later.length) }, (_: unknown, i: number) => [
    ...earlier.slice(i, i + 1),
    ...later.slice(i, i + 1),
  ]);
  return pairs.flat();
}

async function readAround(typed: string, count: number, scope: ToolScope, store: MessageStore): Promise<string> {
  const cited = numbered(typed, scope);
  if (!cited) throw new Refusal(noMessageNumbered(typed));
  const message = await store.get(cited.id);
  if (!message) throw new Refusal(`The message with the number ${typed} was deleted.`);
  const { id, channelId } = message;
  const side = {
    channelIds: [channelId],
    excludeIds: scope.messageId === undefined ? [] : [scope.messageId],
    // So many on each side: when little was said on one of them, the other fills the room.
    limit: count,
  };
  const earlier = (await store.list({ ...side, beforeId: id })).reverse();
  const later = await store.list({ ...side, afterId: id, earliest: true });
  const nearest = [message, ...nearestFirst(earlier, later)].slice(0, count);
  const channel = channelLabel(await scope.channelName(channelId));
  return listMessages(nearest, scope, ({ text, shown, first, last }: Listing): string => {
    const isShown = new Set(shown.map((one: StoredMessage): string => one.id));
    const isMissing = (one: StoredMessage): boolean => !isShown.has(one.id);
    return lines(
      `What was said around [#${scope.refs.number(message)}] in ${channel}, oldest first:`,
      text,
      earlier.some(isMissing) && `More was said before: read on with before "${first}".`,
      later.some(isMissing) && `More was said after: read on with after "${last}".`,
    );
  });
}

async function readPage(
  input: z.output<typeof readInput>,
  scope: ToolScope,
  { store, now = Date.now }: MessageToolOptions,
): Promise<string> {
  const { in: channelName, after, before, count } = input;
  const { since, until } = stretchOf({ after, before }, scope, now());
  // Whoever reads on from a message means its channel.
  const id = since?.channelId ?? until?.channelId ?? scope.channelId;
  if (channelName === undefined && !scope.readable.has(id)) throw new Refusal('Say with in which channel to read.');
  const channel = await channelOf(channelName ?? id, scope);

  const found = await store.list({
    channelIds: [channel.id],
    afterId: since?.id,
    beforeId: until?.id,
    excludeIds: scope.messageId === undefined ? [] : [scope.messageId],
    earliest: since !== undefined,
    limit: count + 1,
  });
  const wanted = [`in ${channelLabel(channel.name)}`, since?.words, until?.words].filter(Boolean).join(' ');
  if (!found.length) return lines(`There are no messages ${wanted}.`, since?.note, until?.note);
  const nearest = (since ? found : found.reverse()).slice(0, count);
  return listMessages(nearest, scope, ({ text, shown, first, last }: Listing): string =>
    lines(
      `${since ? 'The first' : 'The latest'} ${countOf(shown)} ${wanted}, oldest first:`,
      text,
      found.length > shown.length &&
        (since
          ? `More was said after: read on with after "${last}".`
          : `More was said before: read on with before "${first}".`),
      since?.note,
      until?.note,
    ),
  );
}

/**
 * Makes the tools with which the model searches and reads the messages of the server, in the channels the asker can
 * read and in no others: what is elsewhere does not exist for them, and no text says that it does.
 *
 * @param options What they work with.
 * @returns The tools.
 */
export function createMessageTools(options: MessageToolOptions): OwnTool[] {
  return [
    defineTool({
      name: 'search_messages',
      description:
        "Searches this server's messages again, with other words or by person, channel and time. Call it when the messages you were given do not answer the question, before you say that you did not find something. Without query it gives the latest messages that fit.",
      input: searchInput,
      status: searchStatus,
      run: (input: z.output<typeof searchInput>, scope: ToolScope): Promise<string> => searchMessages(input, scope, options),
    }),
    defineTool({
      name: 'read_messages',
      description:
        'Reads a conversation: what was said before and after a message you were shown (around), or a channel page by page (in, after, before). Call it when one message alone does not say what was meant or decided.',
      input: readInput,
      status: readStatus,
      run: (input: z.output<typeof readInput>, scope: ToolScope): Promise<string> => {
        const { around, count } = input;
        if (around === undefined) return readPage(input, scope, options);
        if (input.in !== undefined || input.after !== undefined || input.before !== undefined) {
          throw new Refusal('Use around alone, without in, after or before.');
        }
        return readAround(String(around), count, scope, options.store);
      },
    }),
  ];
}
