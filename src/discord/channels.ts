import { ChannelType, PermissionFlagsBits, SeyfertError } from 'seyfert';
import type { UsingClient } from 'seyfert';
import type { Actor } from '../access';
import { DISCORD_WAIT_MS, THREAD_MEMBER_MS } from '../config';
import { inTime } from '../inTime';
import { type Remembered, remembered } from '../remembered';
import type { ChannelInfo, MessageStore } from '../storage/messageStore';
import { channelPermissions } from './permissions';

/**
 * What Discord answers when it is asked for someone who is not in a private thread: 404 when they are outside, and 403
 * when the bot is and may not know.
 */
const OUTSIDE: readonly unknown[] = [403, 404];

/** What is remembered of one person and one private thread. */
interface Membership {
  /** Whether they are in it. */
  readonly isMember: Remembered<boolean>;
  /** When Discord last answered, in milliseconds; undefined while it is being asked. */
  answeredAt: number | undefined;
}

/**
 * Knows who is in which private thread. What Discord says is remembered for a minute per person and thread, so that it
 * is not asked again with every question of a conversation: someone put out of a thread can read it for up to a minute
 * longer, and someone let in may have to wait as long.
 */
export class ThreadMembers {
  /** What Discord said, by thread and person. */
  private readonly known = new Map<string, Membership>();

  /**
   * @param client Asks Discord.
   * @param now The clock, in milliseconds.
   */
  constructor(
    /** Asks Discord. */
    private readonly client: Pick<UsingClient, 'logger' | 'threads'>,
    /** The clock, in milliseconds. */
    private readonly now: () => number,
  ) {}

  /**
   * Says whether someone is in a private thread.
   *
   * @param threadId The thread.
   * @param userId The person.
   * @returns Whether they are. No as well when Discord does not say, or not in time.
   */
  async includes(threadId: string, userId: string): Promise<boolean> {
    const key = `${threadId} ${userId}`;
    const { isMember } = this.known.get(key) ?? this.add(key, threadId, userId);
    try {
      const answer = await inTime(isMember.get(), DISCORD_WAIT_MS);
      if (answer === undefined) this.client.logger.warn(`Discord did not say in time who is in thread ${threadId}.`);
      return answer ?? false;
    } catch {
      // The log has it from the request itself, which others may have waited for as well, or nobody any more.
      return false;
    }
  }

  /** Begins to remember one person and thread, and forgets those whose answer is too old to be used. */
  private add(key: string, threadId: string, userId: string): Membership {
    const { known, now } = this;
    for (const [other, { answeredAt }] of known) {
      // While Discord is being asked it stays, so that whoever wants to know the same shares that request.
      if (answeredAt === undefined) continue;
      const age = now() - answeredAt;
      // An answer from the future means that the clock was set back: how old it is nobody knows.
      if (age < 0 || age >= THREAD_MEMBER_MS) known.delete(other);
    }
    const load = async (): Promise<boolean> => {
      membership.answeredAt = undefined;
      try {
        return await this.ask(threadId, userId);
      } finally {
        membership.answeredAt = now();
      }
    };
    const membership: Membership = {
      isMember: remembered(load, { freshMs: THREAD_MEMBER_MS, staleMs: THREAD_MEMBER_MS, now }),
      answeredAt: undefined,
    };
    known.set(key, membership);
    return membership;
  }

  private async ask(threadId: string, userId: string): Promise<boolean> {
    const { logger, threads } = this.client;
    try {
      await threads.fetchMember(threadId, userId, false);
      return true;
    } catch (error) {
      if (error instanceof SeyfertError && OUTSIDE.includes(error.metadata?.status)) {
        logger.debug(`No thread membership for ${userId} in ${threadId}: ${String(error)}`);
        return false;
      }
      logger.error(`Could not ask Discord who is in thread ${threadId}:`, error);
      throw error;
    }
  }
}

/**
 * Remembers what is needed to check later who may read this channel's messages.
 *
 * @param client The connected bot.
 * @param store Where it is kept.
 * @param guildId The channel's server.
 * @param channelId The channel.
 * @returns Once it is recorded.
 */
export async function rememberChannel(
  client: Pick<UsingClient, 'channels'>,
  store: MessageStore,
  guildId: string,
  channelId: string,
): Promise<void> {
  if (await store.hasChannel(channelId)) return;
  const channel = await client.channels.fetch(channelId);
  const isThread = channel.isThread();
  await store.saveChannel({
    id: channelId,
    guildId,
    threadParentId: isThread ? (channel.parentId ?? null) : null,
    privateThread: isThread && channel.type === ChannelType.PrivateThread,
  });
}

/**
 * The stored channels of a server whose history the member may read. Anything that cannot be verified
 * (a channel that no longer exists or the bot cannot see, a private thread whose members Discord does not name in time)
 * is left out.
 *
 * @param client The connected bot.
 * @param store The recorded channels.
 * @param guildId The server.
 * @param asker Who wants to read, with the roles they have in the server.
 * @param members Who is in which private thread. One that is given each time remembers it for a minute, so someone put
 *   out of a thread can read it for up to a minute longer. When absent, Discord is asked, once for each such thread.
 * @returns The ids of the readable channels and threads.
 */
export async function readableChannelIds(
  client: Pick<UsingClient, 'cache' | 'logger' | 'threads'>,
  store: Pick<MessageStore, 'channelsIn'>,
  guildId: string,
  asker: Actor,
  members: ThreadMembers = new ThreadMembers(client, Date.now),
): Promise<string[]> {
  const guild = await client.cache.guilds?.raw(guildId);
  const roles = await client.cache.roles?.valuesRaw(guildId);
  if (!guild || !roles) return [];

  const canRead = async (channel: ChannelInfo): Promise<boolean> => {
    // A thread has no permissions of its own: its parent's apply.
    const permissionChannelId = channel.threadParentId ?? channel.id;
    const permissionChannel = await client.cache.channels?.raw(permissionChannelId);
    if (!permissionChannel) return false;
    const permissions = channelPermissions({
      guildId,
      ownerId: guild.owner_id,
      memberId: asker.id,
      memberRoleIds: asker.roleIds,
      roles,
      overwrites: (await client.cache.overwrites?.raw(permissionChannelId)) ?? [],
    });
    const needed = permissionsToRead(permissionChannel.type);
    if ((permissions & needed) !== needed) return false;
    if (!channel.privateThread || permissions & PermissionFlagsBits.ManageThreads) return true;
    return members.includes(channel.id, asker.id);
  };

  const channels = await store.channelsIn(guildId);
  const readable = await Promise.all(channels.map(canRead));
  return channels
    .filter((_: ChannelInfo, i: number): boolean => readable[i])
    .map((channel: ChannelInfo): string => channel.id);
}

/**
 * The stored channels of a server that every member of it may read: `@everyone` may, and no role or member is
 * shut out. A private thread never is.
 *
 * @param client The connected bot.
 * @param store The recorded channels.
 * @param guildId The server.
 * @returns The ids of those channels and threads.
 */
export async function openChannelIds(
  client: Pick<UsingClient, 'cache'>,
  store: Pick<MessageStore, 'channelsIn'>,
  guildId: string,
): Promise<string[]> {
  const guild = await client.cache.guilds?.raw(guildId);
  const roles = await client.cache.roles?.valuesRaw(guildId);
  if (!guild || !roles) return [];

  const isOpen = async (channel: ChannelInfo): Promise<boolean> => {
    if (channel.privateThread) return false;
    const permissionChannelId = channel.threadParentId ?? channel.id;
    const permissionChannel = await client.cache.channels?.raw(permissionChannelId);
    if (!permissionChannel) return false;
    const overwrites = (await client.cache.overwrites?.raw(permissionChannelId)) ?? [];
    const needed = permissionsToRead(permissionChannel.type);
    // Nobody's id and no roles: what `@everyone` alone may do.
    const everyone = channelPermissions({
      guildId,
      ownerId: guild.owner_id,
      memberId: '',
      memberRoleIds: [],
      roles,
      overwrites,
    });
    if ((everyone & needed) !== needed) return false;
    return overwrites.every((overwrite): boolean => (BigInt(overwrite.deny) & needed) === 0n);
  };

  const channels = await store.channelsIn(guildId);
  const open = await Promise.all(channels.map(isOpen));
  return channels
    .filter((_: ChannelInfo, i: number): boolean => open[i])
    .map((channel: ChannelInfo): string => channel.id);
}

/** What it takes to read a channel's messages. */
function permissionsToRead(type: ChannelType): bigint {
  const read = PermissionFlagsBits.ViewChannel | PermissionFlagsBits.ReadMessageHistory;
  // The chat of a voice channel is only open to those who may connect.
  const voice = type === ChannelType.GuildVoice || type === ChannelType.GuildStageVoice;
  return voice ? read | PermissionFlagsBits.Connect : read;
}
