import { ChannelType, PermissionFlagsBits } from 'seyfert';
import type { UsingClient } from 'seyfert';
import type { ChannelInfo, MessageStore } from '../storage/messageStore';
import { channelPermissions } from './permissions';

/** Who wants to read. */
export interface Asker {
  /** The Discord user. */
  id: string;
  /** The roles they have in the server. */
  roleIds: readonly string[];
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
  client: UsingClient,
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
 * (a channel that no longer exists or the bot cannot see) is left out.
 *
 * @param client The connected bot.
 * @param store The recorded channels.
 * @param guildId The server.
 * @param asker Who wants to read.
 * @returns The ids of the readable channels and threads.
 */
export async function readableChannelIds(
  client: UsingClient,
  store: MessageStore,
  guildId: string,
  asker: Asker,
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
    return isThreadMember(client, channel.id, asker.id);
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
export async function openChannelIds(client: UsingClient, store: MessageStore, guildId: string): Promise<string[]> {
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

async function isThreadMember(client: UsingClient, threadId: string, userId: string): Promise<boolean> {
  try {
    await client.threads.fetchMember(threadId, userId, false);
    return true;
  } catch (error) {
    // Discord answers "Unknown Member" for people outside the thread. Any failure hides the thread.
    client.logger.debug(`No thread membership for ${userId} in ${threadId}: ${String(error)}`);
    return false;
  }
}
