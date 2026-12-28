import { SeyfertError, type UsingClient } from 'seyfert';
import { z } from 'zod';
import { rememberChannel } from '../discord/channels';
import type { MessageStore, StoredMessage, SyncState } from '../storage/messageStore';
import { DIGEST_LIMITS } from './limits';

/** What is read of a channel that Discord named. */
const channelSchema = z.object({ last_message_id: z.string().nullish() });

/** Discord's word for the latest message of a channel. */
interface Latest {
  readonly channelId: string;
  /**
   * The message, which may be deleted by now: null when nobody ever wrote there, and undefined when nothing is known of
   * the channel, such as of an archived thread.
   */
  readonly named: string | null | undefined;
}

/**
 * Says whether nothing is known to be missing of what was written after a message, once channels were loaded.
 *
 * @param afterId The id of that message.
 * @returns Whether that is so at this moment: older messages may still be loading.
 */
export type IsWhole = (afterId: string) => Promise<boolean>;

/** What Discord answers when it is asked for the messages of a channel that is gone. */
const GONE = 404;

function isLater(id: string, other: string): boolean {
  return BigInt(id) > BigInt(other);
}

/** Puts the latest first, and what has none last. */
function latestFirst(a: string | null | undefined, b: string | null | undefined): number {
  return Number(BigInt(b ?? 0) - BigInt(a ?? 0));
}

/** The latest message of a channel as Discord named it when the bot connected: it may have missed that one. */
async function latestNamed(client: UsingClient, channelId: string): Promise<Latest> {
  const { data } = channelSchema.safeParse(await client.cache.channels?.raw(channelId));
  return { channelId, named: data?.last_message_id };
}

/** Whether all that was written between two messages has been read. */
function covers(state: SyncState | undefined, afterId: string, latestId: string): boolean {
  if (!state || isLater(latestId, state.newestId)) return false;
  return state.reachedStart || !isLater(state.oldestId, afterId);
}

/** Whether Discord named a message that was written after another one and was never read. */
async function isBehind(store: MessageStore, { channelId, named }: Latest, afterId: string): Promise<boolean> {
  if (!named || !isLater(named, afterId)) return false;
  return !covers(await store.getSync(channelId), afterId, named);
}

/**
 * Records that a channel is read up to the message Discord named. When that one was deleted, nothing that is stored
 * says so, and the channel would be loaded again each time, in the place of another one.
 */
async function recordRead(store: MessageStore, { channelId, named }: Latest): Promise<void> {
  if (!named) return;
  if (await store.getSync(channelId)) await store.advanceNewest(channelId, named);
  else await store.saveSync(channelId, { newestId: named, oldestId: named, reachedStart: true });
}

/**
 * Loads what the bot has missed of a channel, as far as that is quick.
 *
 * @param client The connected bot.
 * @param guildId Its server.
 * @param channelId The channel.
 * @returns What says whether something is missing. It never rejects: what went wrong is in the log.
 */
export async function loadChannel(client: UsingClient, guildId: string, channelId: string): Promise<IsWhole> {
  const { store, history } = client.services;
  const latest = await latestNamed(client, channelId);
  try {
    await rememberChannel(client, store, guildId, channelId);
    const loaded = await history.sync(channelId, guildId);
    if (loaded.complete) {
      await recordRead(store, latest);
      return (): Promise<boolean> => Promise.resolve(true);
    }
    if (loaded.latest) {
      // A long history goes on loading for a while, and most of it is older than what is wanted.
      return async (afterId: string): Promise<boolean> => {
        const [state, stored] = await Promise.all([store.getSync(channelId), store.recent(channelId, 1)]);
        return covers(state, afterId, stored.at(-1)?.id ?? '0');
      };
    }
  } catch (error) {
    client.logger.error(`Could not load what is new in channel ${channelId}:`, error);
    // Of a channel that is gone nothing more can come, however often it is tried.
    if (error instanceof SeyfertError && error.metadata?.status === GONE) return (): Promise<boolean> => Promise.resolve(true);
  }
  const { named } = latest;
  // What was written since the bot connected it has heard of, so only what Discord named can be missing.
  return (afterId: string): Promise<boolean> =>
    Promise.resolve(named !== undefined && (named === null || !isLater(named, afterId)));
}

/** Puts channels in the order of their latest stored messages, the latest first. */
async function byLatestStored(store: MessageStore, channels: readonly Latest[]): Promise<string[]> {
  const stored = await Promise.all(
    channels.map(async ({ channelId }: Latest): Promise<readonly [string, string | undefined]> => {
      const [message] = await store.recent(channelId, 1);
      return [channelId, message?.id];
    }),
  );
  return stored.toSorted(([, a], [, b]): number => latestFirst(a, b)).map(([channelId]): string => channelId);
}

/**
 * Loads what the bot has missed of channels at the same time, as far as that is quick. Those in which nothing is missed
 * are left alone. When there are many others, those that were written in last are loaded. A channel of which nothing is
 * known gets a place that is left.
 *
 * @param client The connected bot.
 * @param guildId Their server.
 * @param channelIds The channels, all of which the bot can read.
 * @param afterId What is newer than this id is wanted.
 * @returns What says whether something is missing: only what Discord named and what could not be loaded counts.
 */
export async function loadChannels(
  client: UsingClient,
  guildId: string,
  channelIds: readonly string[],
  afterId: string,
): Promise<IsWhole> {
  const { store } = client.services;
  const { loadedChannels } = DIGEST_LIMITS;
  const all = await Promise.all(channelIds.map((id: string): Promise<Latest> => latestNamed(client, id)));
  const isMissed = await Promise.all(all.map((latest: Latest): Promise<boolean> => isBehind(store, latest, afterId)));
  const behind = all
    .filter((_: Latest, index: number): boolean => isMissed[index])
    .sort((a: Latest, b: Latest): number => latestFirst(a.named, b.named));
  const chosen = behind.slice(0, loadedChannels).map(({ channelId }: Latest): string => channelId);
  const left = behind.slice(loadedChannels);
  if (chosen.length < loadedChannels) {
    const unknown = all.filter(({ named }: Latest): boolean => named === undefined);
    chosen.push(...(await byLatestStored(store, unknown)).slice(0, loadedChannels - chosen.length));
  }
  const loaded = await Promise.all(chosen.map((id: string): Promise<IsWhole> => loadChannel(client, guildId, id)));
  return async (start: string): Promise<boolean> => {
    const missing = await Promise.all([
      ...loaded.map(async (isWhole: IsWhole): Promise<boolean> => !(await isWhole(start))),
      ...left.map((latest: Latest): Promise<boolean> => isBehind(store, latest, start)),
    ]);
    return !missing.includes(true);
  };
}

/**
 * Puts a message among others, if it is not there yet.
 *
 * @param message The message, as whoever pointed at it sees it.
 * @param others The others, all of them later.
 * @returns All of them, oldest first.
 */
export function beginningWith(message: StoredMessage, others: readonly StoredMessage[]): readonly StoredMessage[] {
  return others.some(({ id }: StoredMessage): boolean => id === message.id) ? others : [message, ...others];
}
