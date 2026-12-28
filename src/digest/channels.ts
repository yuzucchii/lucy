import { ChannelType, type UsingClient } from 'seyfert';
import { z } from 'zod';
import type { Actor } from '../access';
import { channelNameOf } from '../chat/model/channels';
import { DISCORD_WAIT_MS } from '../config';
import { readableChannelIds, rememberChannel } from '../discord/channels';
import { excerpt } from '../discord/split';
import { inTime } from '../inTime';
import { Refusal } from '../refusal';
import { findByName } from '../search/names';
import type { ChannelInfo } from '../storage/messageStore';
import type { DigestRequest } from './request';

/** What stands for all channels of the server that someone can read. */
export const EVERYWHERE = 'everywhere';

const THREADS: ReadonlySet<ChannelType> = new Set([
  ChannelType.AnnouncementThread,
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
]);

/** The channels in which people write. A forum has its messages in threads. */
const WRITTEN_IN: ReadonlySet<ChannelType> = new Set([
  ...THREADS,
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
  ChannelType.GuildVoice,
  ChannelType.GuildStageVoice,
]);

/** What is read of a channel that Discord named: a thread says which channel it belongs to. */
const parentSchema = z.object({ parent_id: z.string().nullish() });

/** The channels someone means. */
export interface MeantChannels {
  /** Their ids. */
  readonly ids: readonly string[];
  /** Whether they mean all that they can read; otherwise it is one. */
  readonly isEverywhere: boolean;
}

/** A channel, and what it is called. */
interface NamedChannel {
  readonly id: string;
  readonly name: string;
}

/** The channels of a server: those the bot has recorded, and those it knows of though it never read any of them. */
async function channelsOf(client: UsingClient, guildId: string): Promise<ChannelInfo[]> {
  const recorded = await client.services.store.channelsIn(guildId);
  const isRecorded = new Set(recorded.map(({ id }: ChannelInfo): string => id));
  const known = (await client.cache.channels?.valuesRaw(guildId)) ?? [];
  const others = known
    .filter(({ id, type }): boolean => WRITTEN_IN.has(type) && !isRecorded.has(id))
    .map((channel): ChannelInfo => ({
      id: channel.id,
      guildId,
      threadParentId: THREADS.has(channel.type) ? (parentSchema.parse(channel).parent_id ?? null) : null,
      privateThread: channel.type === ChannelType.PrivateThread,
    }));
  return [...recorded, ...others];
}

/** Which of some channels someone may read at this moment. */
async function readableAmong(
  client: UsingClient,
  guildId: string,
  channels: readonly ChannelInfo[],
  reader: Actor,
): Promise<ReadonlySet<string>> {
  const known = { channelsIn: (): Promise<ChannelInfo[]> => Promise.resolve([...channels]) };
  return new Set(await readableChannelIds(client, known, guildId, reader, client.services.threadMembers));
}

/** Which of some channels the bot itself may read at this moment. Undefined when it does not know its own roles. */
async function openAmong(
  client: UsingClient,
  guildId: string,
  channels: readonly ChannelInfo[],
): Promise<ReadonlySet<string> | undefined> {
  const { botId } = client;
  const member = await client.cache.members?.raw(botId, guildId);
  return member && readableAmong(client, guildId, channels, { id: botId, roleIds: member.roles });
}

/**
 * Leaves out the channels that the bot itself cannot read. Discord names those to it as well, and refuses it their
 * messages.
 *
 * @param client The connected bot.
 * @param guildId Their server.
 * @param channelIds The channels.
 * @returns The others; all of them when the bot does not know its own roles.
 */
export async function openToBot(
  client: UsingClient,
  guildId: string,
  channelIds: readonly string[],
): Promise<readonly string[]> {
  const wanted = new Set(channelIds);
  const channels = (await channelsOf(client, guildId)).filter(({ id }: ChannelInfo): boolean => wanted.has(id));
  const open = await openAmong(client, guildId, channels);
  return open ? channelIds.filter((id: string): boolean => open.has(id)) : channelIds;
}

/**
 * Makes sure that the bot itself can read a channel. Only for a channel that whoever asks can read: the refusal speaks
 * of it.
 *
 * @param client The connected bot.
 * @param guildId Its server.
 * @param channelId The channel.
 * @returns Once that is certain, or cannot be told because the bot does not know its own roles. Rejects with a
 *   {@link Refusal} that says what helps when it cannot.
 */
export async function requireOpenToBot(client: UsingClient, guildId: string, channelId: string): Promise<void> {
  const channels = await channelsOf(client, guildId);
  const asked = channels.find(({ id }: ChannelInfo): boolean => id === channelId);
  // A thread has the permissions of the channel it belongs to.
  const place = asked?.threadParentId ?? channelId;
  const open = await openAmong(
    client,
    guildId,
    channels.filter(({ id }: ChannelInfo): boolean => id === channelId || id === place),
  );
  if (!open || open.has(channelId)) return;
  throw new Refusal(
    asked?.privateThread && open.has(place)
      ? `I am not in the thread <#${channelId}>, so I cannot read it. Mention me there to let me in, then ask me again.`
      : `I cannot read <#${channelId}> myself. Whoever manages this server can let me in: I need View Channel and Read Message History in <#${place}>, and Connect too if it is a voice channel.`,
  );
}

/**
 * Finds out which channels someone may read at this moment.
 *
 * @param client The connected bot.
 * @param request Who asks, and where.
 * @returns The ids of the channels and threads. What cannot be verified is not among them.
 */
export async function readableNow(
  client: UsingClient,
  { guildId, channelId, asker }: DigestRequest,
): Promise<ReadonlySet<string>> {
  const { store } = client.services;
  try {
    // A thread that nobody has written in since the bot started is known to Discord alone.
    const work = rememberChannel(client, store, guildId, channelId).then((): true => true);
    if (!(await inTime(work, DISCORD_WAIT_MS))) client.logger.warn(`Discord did not say in time what channel ${channelId} is.`);
  } catch (error) {
    client.logger.error(`Could not find out what channel ${channelId} is:`, error);
  }
  return readableAmong(client, guildId, await channelsOf(client, guildId), asker);
}

/**
 * Makes sure that someone can read a channel at this moment.
 *
 * @param client The connected bot.
 * @param request Who asks, and where.
 * @param channelId The channel; the one they asked in when absent.
 * @returns Once that is certain. Rejects with a {@link Refusal} when it is not.
 */
export async function requireReadable(
  client: UsingClient,
  request: DigestRequest,
  channelId: string = request.channelId,
): Promise<void> {
  if ((await readableNow(client, request)).has(channelId)) return;
  throw new Refusal('I cannot see for sure that you can read that channel, so I leave its messages alone.');
}

/** Gives some channels with their names. One whose name is not known cannot be meant by one, and is left out. */
async function named(client: UsingClient, channelIds: Iterable<string>): Promise<NamedChannel[]> {
  const channels = await Promise.all(
    [...channelIds].map(async (id: string): Promise<NamedChannel> => ({ id, name: await channelNameOf(client, id) })),
  );
  return channels.filter(({ id, name }: NamedChannel): boolean => name !== id);
}

const nameOf = ({ name }: NamedChannel): readonly string[] => [name];

/**
 * Finds the channels someone means. One they cannot read is spoken of like one that does not exist.
 *
 * @param client What it remembers of Discord.
 * @param typed A name, a mention or an id, or {@link EVERYWHERE}.
 * @param readable The channels they can read.
 * @returns One, or all of them. Rejects with a {@link Refusal} when none or several fit.
 */
export async function channelsMeant(
  client: UsingClient,
  typed: string,
  readable: ReadonlySet<string>,
): Promise<MeantChannels> {
  const wanted = typed.trim();
  if (wanted.toLowerCase() === EVERYWHERE) return { ids: [...readable], isEverywhere: true };
  const id = /^(?:<#)?(\d{1,20})>?$/.exec(wanted)?.[1];
  if (id !== undefined && readable.has(id)) return { ids: [id], isEverywhere: false };
  const found = findByName(wanted.replace(/^#/, ''), await named(client, readable), nameOf);
  if (found.length === 1) return { ids: [found[0].id], isEverywhere: false };
  throw new Refusal(
    found.length
      ? `Several channels fit “${excerpt(wanted)}”. Pick the one you mean from the list that comes up while you type.`
      : `I know of no channel “${excerpt(wanted)}” that you can read. Pick one from the list that comes up while you type.`,
  );
}

/**
 * Finds the channels to offer while someone types which one they mean.
 *
 * @param client What it remembers of Discord.
 * @param typed What they typed so far.
 * @param readable The channels they can read: no other is offered.
 * @returns What to show and what it stands for, {@link EVERYWHERE} first.
 */
export async function channelsToOffer(
  client: UsingClient,
  typed: string,
  readable: ReadonlySet<string>,
): Promise<{ name: string; value: string }[]> {
  const wanted = typed.trim().replace(/^#/, '');
  const channels = await named(client, readable);
  const found = wanted ? findByName(wanted, channels, nameOf) : channels;
  const everywhere = EVERYWHERE.startsWith(wanted.toLowerCase()) ? [{ name: EVERYWHERE, value: EVERYWHERE }] : [];
  return [...everywhere, ...found.map(({ id, name }: NamedChannel) => ({ name: `#${name}`, value: id }))];
}
