import type { UsingClient } from 'seyfert';
import { DISCORD_WAIT_MS } from '../../config';
import { openChannelIds, readableChannelIds, rememberChannel } from '../../discord/channels';
import { inTime } from '../../inTime';
import type { ChannelInfo, StoredMessage } from '../../storage/messageStore';
import type { ChatDependencies } from '../dependencies';
import type { Invocation } from '../invocation';
import type { ChatMessages } from './messages';
import { type Part, part, type ReadPart } from './part';

/** The channels of the server, and who may read what is said in them. */
export interface ChannelAccess {
  /** Those the person asking may read. */
  readonly readable: ReadonlySet<string>;
  /** Those every member of the server may read. */
  readonly open: ReadonlySet<string>;
  /** All that are recorded, by id. */
  readonly channels: ReadonlyMap<string, ChannelInfo>;
}

const NONE: ChannelAccess = { readable: new Set(), open: new Set(), channels: new Map() };

/** Says of two sets of channels together what is known of each. */
function both(one: ChannelAccess, other: ChannelAccess): ChannelAccess {
  return {
    readable: new Set([...one.readable, ...other.readable]),
    open: new Set([...one.open, ...other.open]),
    channels: new Map([...one.channels, ...other.channels]),
  };
}

/**
 * Finds out which channels may be used to answer someone. When the channel of the question is not recorded yet, it is
 * looked up while the others are checked, and then checked by itself: both together wait for Discord as long as one.
 *
 * @param client The connected bot.
 * @param dependencies The recorded channels, and who is in which private thread.
 * @param invocation Who asks, and where.
 * @param read Reads a part that only helps.
 * @returns The channels. None may be read when that cannot be found out.
 */
export function channelAccess(
  client: UsingClient,
  { store, threadMembers }: Pick<ChatDependencies, 'store' | 'threadMembers'>,
  { guildId, channelId, asker, signal }: Invocation,
  read: ReadPart,
): Promise<Part<ChannelAccess>> {
  const isAsked = ({ id }: ChannelInfo): boolean => id === channelId;
  const check = async (channels: ChannelInfo[]): Promise<ChannelAccess> => {
    // Read once, and given to both checks.
    const known = { channelsIn: (): Promise<ChannelInfo[]> => Promise.resolve(channels) };
    const [readable, open] = await Promise.all([
      readableChannelIds(client, known, guildId, asker, threadMembers),
      openChannelIds(client, known, guildId),
    ]);
    const byId = channels.map((channel: ChannelInfo): [string, ChannelInfo] => [channel.id, channel]);
    return { readable: new Set(readable), open: new Set(open), channels: new Map(byId) };
  };
  const lookUp = async (): Promise<ChannelAccess> => {
    await rememberChannel(client, store, guildId, channelId);
    return check((await store.channelsIn(guildId)).filter(isAsked));
  };
  const added = async (): Promise<Part<ChannelAccess>> => {
    const onLateFailure = (error: unknown): void =>
      client.logger.error(`Could not find out what channel ${channelId} is, after an answer went without it:`, error);
    const access = await inTime(lookUp(), DISCORD_WAIT_MS, { signal, onLateFailure });
    if (!access) throw new Error('Discord did not say so in time.');
    return part(access);
  };
  return read(
    'who may read which channel',
    async (): Promise<Part<ChannelAccess>> => {
      const recorded = await store.channelsIn(guildId);
      const missing = part(NONE, 'This channel is not known yet, so its messages may be missing.');
      const [known, { value: asked, notes }] = await Promise.all([
        check(recorded),
        recorded.some(isAsked) ? part(NONE) : read(`what channel ${channelId} is`, added, missing),
      ]);
      return part(both(known, asked), ...notes);
    },
    part(NONE, 'It could not be checked which messages the person asking may read, so you are given none.'),
  );
}

/**
 * Gives the name under which a channel is shown to the model.
 *
 * @param client What it remembers of Discord.
 * @param channelId The channel.
 * @returns Its name, or its id when it has none.
 */
export async function channelNameOf(client: Pick<UsingClient, 'cache'>, channelId: string): Promise<string> {
  const channel = await client.cache.channels?.raw(channelId);
  return channel && 'name' in channel && channel.name ? channel.name : channelId;
}

/**
 * Looks up the names of the channels that a prompt speaks of: that of the question, and those its messages are from.
 *
 * @param client What it remembers of Discord.
 * @param invocation The question.
 * @param chat The messages, once they are there.
 * @param read Reads a part that only helps.
 * @returns The names, by the ids of the channels.
 */
export function channelNames(
  client: Pick<UsingClient, 'cache'>,
  { channelId }: Invocation,
  chat: Promise<Part<ChatMessages>>,
  read: ReadPart,
): Promise<Part<ReadonlyMap<string, string>>> {
  return read(
    'the names of the channels',
    async (): Promise<Part<ReadonlyMap<string, string>>> => {
      const { chain, recent, found } = (await chat).value;
      const messages = [...chain, ...recent, ...found];
      const ids = new Set([channelId, ...messages.map((message: StoredMessage): string => message.channelId)]);
      const names = [...ids].map(async (id: string): Promise<[string, string]> => [id, await channelNameOf(client, id)]);
      return part(new Map(await Promise.all(names)));
    },
    part(new Map<string, string>()),
  );
}
