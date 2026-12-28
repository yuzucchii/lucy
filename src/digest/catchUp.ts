import type { UsingClient } from 'seyfert';
import type { Answer, AnswerHooks } from '../answer';
import { channelNameOf } from '../chat/model/channels';
import { AnswerClock } from '../chat/model/clock';
import { partReader } from '../chat/model/part';
import { plainAnswer } from '../chat/plainAnswer';
import { displayName } from '../discord/record';
import { quoteMessage } from '../discord/render';
import { closedExcerpt } from '../discord/split';
import type { StoredMessage } from '../storage/messageStore';
import { untilStopped } from '../tools/untilStopped';
import { askForDigest } from './ask';
import { channelsMeant, openToBot, readableNow, requireOpenToBot, requireReadable } from './channels';
import { DIGEST_LIMITS } from './limits';
import { beginningWith, loadChannel, loadChannels } from './load';
import { personalityFor, timeZoneFor } from './person';
import type { DigestRequest } from './request';
import { earliestStart, readStart, type Start, startOf, startWith } from './start';
import { summaryPrompt } from './summaryPrompt';

/** What someone wants to catch up on. */
export interface CatchUpWish {
  /** The channel as they typed it, or `everywhere`; the one they are in when absent. */
  readonly channel?: string;
  /** Since when, as they typed it; since they were last there when absent. */
  readonly since?: string;
}

/** What was said, and what there is to tell about it. */
interface Said {
  /** The messages, oldest first. */
  readonly messages: readonly StoredMessage[];
  /** Those that are news to whoever asks. */
  readonly news: readonly StoredMessage[];
  /** Whether more was said than was read: these are the latest then. */
  readonly isCut: boolean;
  /** From when on they are. */
  readonly start: Start;
  /** Whether all that was said since then is there. */
  readonly isWhole: boolean;
  /** Where they looked, such as `in <#1>`. */
  readonly where: string;
  /** What they want to know, for the model. */
  readonly question: string;
}

const READING = 'reading what was said';

/** What the app says when it knows that something is missing. */
const NOT_WHOLE = 'I could not load all of it yet, so some messages may be missing here. Try again in a minute.';

function small(line: string): string {
  return `-# ${line}`;
}

/** A moment as everybody sees it in their own time zone. */
function shownTime(at: number): string {
  return `<t:${Math.floor(at / 1000)}:f>`;
}

function countOf({ length }: readonly StoredMessage[]): string {
  return length === 1 ? '1 message' : `${length} messages`;
}

/** Says from when on something is covered that was too much to read. */
function coveredFrom({ createdAt }: StoredMessage): string {
  return `That is more than I can read at once: this covers what was said from ${shownTime(createdAt)} on.`;
}

/** Reads the latest of what was said, and whether there is more. One is read beyond the limit, which tells that. */
async function readSince(
  client: UsingClient,
  channelIds: readonly string[],
  { afterId }: Start,
): Promise<Pick<Said, 'messages' | 'isCut'>> {
  const limit = DIGEST_LIMITS.messages + 1;
  const messages = await client.services.store.since({ channelIds, afterId, limit });
  return { messages, isCut: messages.length === limit };
}

/** A message with its author, its link and how it begins. */
function linkTo(message: StoredMessage): string {
  return quoteMessage({
    ...message,
    content: closedExcerpt(message.content),
    extraText: closedExcerpt(message.extraText),
  });
}

/** Tells what was said: as a summary, as links when that is little, or that there was nothing. */
async function tell(
  client: UsingClient,
  request: DigestRequest,
  { messages, news, isCut, start, isWhole, where, question }: Said,
  hooks: AnswerHooks,
  clock: AnswerClock,
): Promise<Answer> {
  const { usage, now } = client.services;
  const { asker } = request;
  const remarks = [start.note, !isWhole && NOT_WHOLE].filter((note): note is string => Boolean(note)).map(small);
  if (news.length < DIGEST_LIMITS.worthSummingUp) {
    // Before what was read there can be more, so nothing is said of that time.
    const since = shownTime(isCut ? messages[0].createdAt : start.at);
    const little = news.length
      ? `There is little to sum up: ${countOf(news)} ${where} since ${since}.`
      : `Nothing new ${where} since ${since}.`;
    const covered = isCut ? [small(coveredFrom(messages[0]))] : [];
    return plainAnswer([little, ...covered, ...remarks, ...news.map(linkTo)].join('\n'));
  }

  const read = partReader(client, hooks.signal);
  const channelIds = new Set([request.channelId, ...messages.map(({ channelId }: StoredMessage) => channelId)]);
  const [personality, timeZone, names] = await Promise.all([
    personalityFor(client, read),
    timeZoneFor(client, asker.id, read),
    Promise.all([...channelIds].map(async (id): Promise<[string, string]> => [id, await channelNameOf(client, id)])),
  ]);
  hooks.signal?.throwIfAborted();
  const nameOf = new Map(names);
  const prompt = summaryPrompt({
    ...request,
    messages,
    news,
    question,
    personality,
    timeZone,
    channelName: (id: string): string => nameOf.get(id) ?? id,
    now: new Date(now()),
    botId: client.botId,
    botName: displayName(client.me),
  });
  const { beginsWith } = prompt;
  // Any of those that were not read can be their own, so not even the one beyond the limit is sure to be news.
  const count = isCut ? `More than ${news.length - 1} messages` : countOf(news);
  const head = [
    small(`${count} ${where} since ${shownTime(start.at)}.`),
    beginsWith && small(coveredFrom(beginsWith)),
    ...remarks,
  ];
  // Counted here, because only the model costs anything.
  await usage.begin(asker);
  return askForDigest(client, asker.id, { ...prompt, head: head.filter(Boolean).join('\n') }, hooks, clock);
}

/**
 * Tells someone what they missed.
 *
 * @param client The connected bot.
 * @param request Who asks, and where.
 * @param wish What they want to catch up on.
 * @param hooks Who is told of the answer while it is written.
 * @returns What to send. Rejects with a refusal when they mean no channel that they and the bot can read or no time in
 *   the past, or when their daily limit is used up.
 */
export async function catchUp(
  client: UsingClient,
  request: DigestRequest,
  { channel, since }: CatchUpWish,
  hooks: AnswerHooks,
): Promise<Answer> {
  const { signal, onStatus } = hooks;
  const { store, now } = client.services;
  const { guildId, channelId, asker } = request;
  const clock = new AnswerClock(client, client.services, asker.id);
  onStatus?.(READING);

  const work = async (): Promise<Said> => {
    const meant =
      channel === undefined
        ? { ids: [channelId], isEverywhere: false }
        : await channelsMeant(client, channel, await readableNow(client, request));
    if (channel === undefined) await requireReadable(client, request);
    const { isEverywhere } = meant;
    if (!isEverywhere) await requireOpenToBot(client, guildId, meant.ids[0]);
    const ids = isEverywhere ? await openToBot(client, guildId, meant.ids) : meant.ids;
    const zone = await timeZoneFor(client, asker.id, partReader(client, signal));
    const said = since === undefined ? undefined : readStart(since, now(), zone);
    // Their own last message can be among what is still to be loaded.
    const { afterId } = said ?? earliestStart(now());
    const isWholeAfter = isEverywhere
      ? await loadChannels(client, guildId, ids, afterId)
      : await loadChannel(client, guildId, ids[0]);
    // Loading takes a while, in which they can have lost a channel.
    const readable = await readableNow(client, request);
    const channelIds = ids.filter((id: string): boolean => readable.has(id));
    if (!isEverywhere && !channelIds.length) await requireReadable(client, request, ids[0]);
    const start = said ?? (await startOf(store, channelIds, asker.id, now()));
    // Asked before they are read: what comes in between is not among them.
    const isWhole = await isWholeAfter(start.afterId);
    const { messages, isCut } = await readSince(client, channelIds, start);
    return {
      messages,
      isCut,
      // What they wrote themselves is no news to them.
      news: messages.filter(({ authorId }: StoredMessage): boolean => authorId !== asker.id),
      start,
      isWhole,
      where: isEverywhere ? 'in the channels we can both read' : `in <#${ids[0]}>`,
      question: 'What did I miss?',
    };
  };
  return tell(client, request, await untilStopped(work(), signal), hooks, clock);
}

/**
 * Sums up for someone what was said from a message on.
 *
 * @param client The connected bot.
 * @param request Who asks, and in the channel of the message.
 * @param messageId The message, which is part of it.
 * @param first The message as they see it; absent when there is nothing to read in it.
 * @param hooks Who is told of the answer while it is written.
 * @returns What to send. Rejects with a refusal when they or the bot cannot read the channel, or when their daily limit
 *   is used up.
 */
export async function sumUpFrom(
  client: UsingClient,
  request: DigestRequest,
  messageId: string,
  first: StoredMessage | undefined,
  hooks: AnswerHooks,
): Promise<Answer> {
  const { signal, onStatus } = hooks;
  const { guildId, channelId, asker } = request;
  const clock = new AnswerClock(client, client.services, asker.id);
  onStatus?.(READING);

  const work = async (): Promise<Said> => {
    await requireReadable(client, request);
    await requireOpenToBot(client, guildId, channelId);
    const start = startWith(messageId);
    const isWholeAfter = await loadChannel(client, guildId, channelId);
    await requireReadable(client, request);
    const isWhole = await isWholeAfter(start.afterId);
    const { messages: later, isCut } = await readSince(client, [channelId], start);
    const messages = first ? beginningWith(first, later) : later;
    // They chose where it begins, so what they wrote themselves belongs to it.
    return { messages, news: messages, isCut, start, isWhole, where: `in <#${channelId}>`, question: 'Sum this up for me.' };
  };
  return tell(client, request, await untilStopped(work(), signal), hooks, clock);
}
