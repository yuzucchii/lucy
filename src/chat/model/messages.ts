import type { UsingClient } from 'seyfert';
import { LIMITS } from '../../config';
import type { SearchHit } from '../../search/messageSearch';
import type { StoredMessage } from '../../storage/messageStore';
import type { ChatDependencies } from '../dependencies';
import type { Invocation } from '../invocation';
import type { ChannelAccess } from './channels';
import { type Part, part, type ReadPart } from './part';
import { replyChain } from './replyChain';

/** The messages an answer can be built from. The person asking may read each of them. */
export interface ChatMessages {
  /** Those the question replies to, oldest first and the direct one last. */
  readonly chain: readonly StoredMessage[];
  /** The latest ones of the channel, oldest first. */
  readonly recent: readonly StoredMessage[];
  /** Those that match the question, best first. The best few have what was written around them right behind them. */
  readonly found: readonly StoredMessage[];
}

/** What a question is answered from in the chat. */
type ChatSource = Pick<ChatDependencies, 'store' | 'search' | 'history'>;

/** Loads what the bot has missed of the channel, as far as that is quick. */
async function catchUp({ history }: ChatSource, { channelId, guildId, signal }: Invocation): Promise<Part<void>> {
  const { latest, complete } = await history.sync(channelId, guildId, signal);
  if (!latest) return part(undefined, 'The latest messages of this channel are still being loaded, so some may be missing.');
  if (complete) return part(undefined);
  return part(undefined, 'Older messages of this channel are still being loaded, so search may miss some.');
}

/** Finds the messages that match a question, and puts behind the best of them what was written right before and after. */
async function matching(
  { store, search }: ChatSource,
  { guildId, question }: Invocation,
  asking: ReadonlySet<string>,
  readable: ReadonlySet<string>,
  repliedTo: StoredMessage | undefined,
  read: ReadPart,
): Promise<StoredMessage[]> {
  const hits = await search.search({
    guildId,
    channelIds: [...readable],
    // A question such as "who wrote this?" is about the message replied to.
    query: [question, repliedTo?.content.slice(0, 200)].filter(Boolean).join('\n'),
    limit: LIMITS.searchHits,
    excludeIds: [...asking, ...(repliedTo ? [repliedTo.id] : [])],
  });
  const withNeighbours = hits.map(async ({ message }: SearchHit, place: number): Promise<StoredMessage[]> => {
    if (place >= LIMITS.hitsWithNeighbours) return [message];
    const { value: around } = await read(
      `what was written around message ${message.id}`,
      async (): Promise<Part<StoredMessage[]>> => part(await store.around(message.id, { before: 1, after: 1 })),
      part([]),
    );
    return [message, ...around];
  });
  const found = (await Promise.all(withNeighbours)).flat();
  // Each once, in its best place. What the prompt holds anyway is left out when that is built.
  const byId = new Map(found.map((message: StoredMessage): [string, StoredMessage] => [message.id, message]));
  return [...byId.values()].filter(({ id }: StoredMessage): boolean => !asking.has(id));
}

/**
 * Reads the messages a question can be answered from: what it replies to, the latest ones of its channel, and those of
 * the server that match it.
 *
 * @param client The connected bot.
 * @param source The stored messages, their search and what loads them.
 * @param invocation The question.
 * @param access The channels that the person asking may read, once that is known.
 * @param read Reads a part that only helps.
 * @returns The messages.
 */
export async function chatMessages(
  client: UsingClient,
  source: ChatSource,
  invocation: Invocation,
  access: Promise<Part<ChannelAccess>>,
  read: ReadPart,
): Promise<Part<ChatMessages>> {
  const { guildId, channelId, messageId, askedBefore = [], replyToId } = invocation;
  const { store } = source;
  // What asks the question is no answer to it.
  const asking = new Set([...askedBefore, ...(messageId === undefined ? [] : [messageId])]);
  const loaded = read(
    `the history of channel ${channelId}`,
    (): Promise<Part<void>> => catchUp(source, invocation),
    part(undefined, 'Not all of the history of this channel could be read, so messages may be missing.'),
  );
  const stored = read(
    'the message a question replies to',
    async (): Promise<Part<StoredMessage | undefined>> => part(replyToId ? await store.get(replyToId) : undefined),
    part(undefined),
  ).then(({ value }: Part<StoredMessage | undefined>) => value);
  const replies = replyChain(client, invocation, stored, read);

  const { readable } = (await access).value;
  const mayShow = (message: StoredMessage): boolean =>
    message.guildId === guildId && readable.has(message.channelId);
  // One that is not stored yet is waited for: without it, nobody knows what the question is about.
  const repliedTo = (await stored) ?? (await replies).value.at(-1);
  const { notes } = await loaded;

  const [recent, found, chain] = await Promise.all([
    read(
      `the latest messages of channel ${channelId}`,
      async (): Promise<Part<StoredMessage[]>> => {
        if (!readable.has(channelId)) return part([]);
        const latest = await store.recent(channelId, LIMITS.recentMessages + asking.size);
        return part(latest.filter(({ id }: StoredMessage): boolean => !asking.has(id)));
      },
      part([], 'The latest messages of this channel could not be read.'),
    ),
    read(
      'the messages that match a question',
      async (): Promise<Part<StoredMessage[]>> =>
        part(
          await matching(source, invocation, asking, readable, repliedTo && mayShow(repliedTo) ? repliedTo : undefined, read),
        ),
      part([], 'The search over the messages of this server failed, so what it would have found is missing.'),
    ),
    replies,
  ]);
  return part(
    {
      chain: chain.value.filter(mayShow),
      recent: recent.value,
      found: found.value.filter(mayShow),
    },
    ...notes,
    ...chain.notes,
    ...recent.notes,
    ...found.notes,
  );
}
