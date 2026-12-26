import { type APIChannel, type ChannelType, OverwriteType, PermissionFlagsBits, SeyfertError, type UsingClient } from 'seyfert';
import { Refusal } from '../refusal';
import { channelPermissions, type PermissionInput } from './permissions';

/** A channel's exception for a role or a member, as Discord gives it. */
export type Overwrite = PermissionInput['overwrites'][number];

/** An exception the bot writes. */
export type TypedOverwrite = Overwrite & { type: OverwriteType };

/** Who a private channel is for. */
export interface Audience {
  /** The server, whose id is also the id of its `@everyone` role. */
  guildId: string;
  /** The bot's user id. */
  botId: string;
  /** The members who may see the channel. */
  viewers: readonly string[];
}

/** A channel as far as private channels care. */
export interface SeenChannel {
  /** Its id. */
  id: string;
  /** What kind it is. */
  type: ChannelType;
  /** Its name. */
  name: string;
  /** The category it is in. */
  parentId: string | undefined;
  /** Its exceptions. */
  overwrites: readonly Overwrite[];
}

/** A server as far as private channels care. */
export interface ServerView {
  /** Who the channel is for. */
  audience: Audience;
  /** The server's channels. */
  channels: SeenChannel[];
  /** The bot's permissions in the server. */
  held: bigint;
}

/** A channel the bot made and keeps private. */
export interface KeptChannel {
  /** Its server. */
  guildId: string;
  /** Its id. */
  channelId: string;
}

/** A permission and what Discord calls it. */
export type NamedPermission = readonly [bigint, string];

/** The part of the bot private channels are looked at and changed through. */
export type ServerClient = Pick<UsingClient, 'botId' | 'guilds' | 'proxy'>;

/** What it takes to talk in a channel. */
const TALK: bigint =
  PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages | PermissionFlagsBits.ReadMessageHistory;

/**
 * The exceptions that hide a channel from everyone but its audience. A server's own administrators see it anyway.
 *
 * @param audience Who it is for.
 * @param botAlso What the bot does in the channel besides talking. It must hold that in the server.
 * @returns The exceptions, as Discord takes them.
 */
export function privateOverwrites({ guildId, botId, viewers }: Audience, botAlso: bigint): TypedOverwrite[] {
  const member = (id: string, allow: bigint): TypedOverwrite => ({
    id,
    type: OverwriteType.Member,
    allow: String(allow),
    deny: '0',
  });
  return [
    { id: guildId, type: OverwriteType.Role, allow: '0', deny: String(PermissionFlagsBits.ViewChannel) },
    member(botId, TALK | botAlso),
    ...viewers.filter((id: string): boolean => id !== botId).map((id: string): TypedOverwrite => member(id, TALK)),
  ];
}

/**
 * Says whether a channel has exactly these exceptions, in any order.
 *
 * @param found What the channel has.
 * @param wanted What it should have.
 * @returns Whether it does.
 */
export function sameOverwrites(found: readonly Overwrite[], wanted: readonly Overwrite[]): boolean {
  const written = (overwrites: readonly Overwrite[]): string =>
    overwrites
      .map(({ id, type, allow, deny }: Overwrite): string => `${type}:${id}:${BigInt(allow)}:${BigInt(deny)}`)
      .sort()
      .join(' ');
  return written(found) === written(wanted);
}

/**
 * Says whether anyone outside the audience is let into a channel.
 *
 * @param found The exceptions the channel has.
 * @param audience Who it is for.
 * @returns Whether `@everyone` is not shut out, or a role or another member is let in.
 */
export function openToOthers(found: readonly Overwrite[], { guildId, botId, viewers }: Audience): boolean {
  const view = PermissionFlagsBits.ViewChannel;
  const everyone = found.find((overwrite: Overwrite): boolean => overwrite.id === guildId);
  if (!everyone || !(BigInt(everyone.deny) & view)) return true;
  const inside = new Set([botId, ...viewers]);
  return found.some(
    (overwrite: Overwrite): boolean =>
      (BigInt(overwrite.allow) & view) !== 0n &&
      (overwrite.type !== OverwriteType.Member || !inside.has(overwrite.id)),
  );
}

/**
 * Says whether Discord says that what was asked for is not there.
 *
 * @param error What a call failed with.
 * @returns Whether it does.
 */
export function isMissing(error: unknown): boolean {
  return error instanceof SeyfertError && error.metadata?.status === 404;
}

/** Whether Discord says that the bot is not in a server. */
function isNotThere(error: unknown): boolean {
  return error instanceof SeyfertError && (error.metadata?.status === 404 || error.metadata?.status === 403);
}

/**
 * Reads what private channels care about in a channel.
 *
 * @param channel The channel as Discord gives it.
 * @returns It.
 */
export function seenChannel(channel: APIChannel): SeenChannel {
  return {
    id: channel.id,
    type: channel.type,
    name: channel.name ?? '',
    parentId: 'parent_id' in channel ? (channel.parent_id ?? undefined) : undefined,
    overwrites: 'permission_overwrites' in channel ? (channel.permission_overwrites ?? []) : [],
  };
}

/**
 * Reads a server's channels and what the bot may do there, as they are now.
 *
 * @param client Discord.
 * @param guildId The server.
 * @param allowed The users a channel is for; those who are not in the server are left out.
 * @returns The server.
 */
export async function viewServer(
  client: ServerClient,
  guildId: string,
  allowed: readonly string[],
): Promise<ServerView> {
  const guild = client.proxy.guilds(guildId);
  const [channels, roles, me] = await Promise.all([
    guild.channels.get(),
    guild.roles.get(),
    guild.members(client.botId).get(),
  ]);
  const viewers: string[] = [];
  // Discord takes no permissions for people who are not in the server.
  for (const userId of allowed) {
    try {
      await guild.members(userId).get();
      viewers.push(userId);
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
  const held = channelPermissions({
    guildId,
    // A bot cannot own a server.
    ownerId: '',
    memberId: client.botId,
    memberRoleIds: me.roles,
    roles,
    overwrites: [],
  });
  return { audience: { guildId, botId: client.botId, viewers }, channels: channels.map(seenChannel), held };
}

/**
 * Refuses when the bot lacks a permission in a server, naming what it lacks.
 *
 * @param held The bot's permissions there.
 * @param needed What it takes.
 * @returns Nothing; throws a {@link Refusal} when one is missing.
 */
export function requirePermissions(held: bigint, needed: readonly NamedPermission[]): void {
  const missing = needed.filter(([bit]: NamedPermission): boolean => !(held & bit));
  if (!missing.length) return;
  const names = missing.map(([, name]: NamedPermission): string => name).join(' and ');
  throw new Refusal(
    `The bot lacks the ${names} permission in this server. Give it to the bot's role, or add the bot again with the invite link it logs at start.`,
  );
}

/**
 * Puts a channel's permissions right if the bot may; changing them takes Manage Roles.
 *
 * @param client Discord.
 * @param server The channel's server.
 * @param channel The channel.
 * @param botAlso What the bot does there besides talking.
 * @returns Whether they are right.
 */
export async function keepPrivate(
  client: ServerClient,
  server: ServerView,
  channel: SeenChannel,
  botAlso: bigint,
): Promise<boolean> {
  const wanted = privateOverwrites(server.audience, botAlso);
  if (sameOverwrites(channel.overwrites, wanted)) return true;
  if (!(server.held & PermissionFlagsBits.ManageRoles)) return false;
  await client.guilds.channels.edit(server.audience.guildId, channel.id, { permission_overwrites: wanted });
  return true;
}

/**
 * Puts the permissions of channels right, in every server they are in.
 *
 * @param client Discord.
 * @param kept The channels.
 * @param allowed The users they are for.
 * @param botAlso What the bot does in them besides talking.
 * @returns The channels that are not as they should be and stay so.
 */
export async function keepAllPrivate(
  client: ServerClient,
  kept: readonly KeptChannel[],
  allowed: readonly string[],
  botAlso: bigint,
): Promise<string[]> {
  const outdated: string[] = [];
  for (const guildId of new Set(kept.map((one: KeptChannel): string => one.guildId))) {
    let server: ServerView;
    try {
      server = await viewServer(client, guildId, allowed);
    } catch (error) {
      // A server the bot was removed from: there is nothing to secure, and the others still need it.
      if (isNotThere(error)) continue;
      throw error;
    }
    for (const { channelId } of kept) {
      const channel = server.channels.find((candidate: SeenChannel): boolean => candidate.id === channelId);
      if (channel && !(await keepPrivate(client, server, channel, botAlso))) outdated.push(channel.id);
    }
  }
  return outdated;
}
