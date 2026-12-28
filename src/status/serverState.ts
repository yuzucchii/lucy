import { ChannelType, OverwriteType, PermissionFlagsBits } from 'seyfert';
import type { AccessAudience, AccessList } from '../access';
import { missingPermissions, type NeededPermission } from '../discord/invite';
import {
  isMissing,
  type Overwrite,
  privateOverwrites,
  sameOverwrites,
  type SeenChannel,
  type ServerClient,
  type ServerView,
  viewServer,
} from '../discord/privateChannels';
import type { AgentChannel } from '../models/agentChannel';
import type { AgentChannelStore } from '../storage/agentChannelStore';
import type { LucyChannelStore } from '../storage/lucyChannelStore';

/** What a server is looked at with. */
export interface ServerStateOptions {
  /** Discord. */
  readonly client: ServerClient;
  /** Whom the private channels are for. */
  readonly access: Pick<AccessList, 'audience'>;
  /** Where the bot answers without a mention. */
  readonly lucyChannels: Pick<LucyChannelStore, 'ofGuild'>;
  /** Which channel is for which agent. */
  readonly agentChannels: Pick<AgentChannelStore, 'all'>;
}

/** A private channel of the bot. */
export interface RoomState {
  /** The channel. */
  readonly channelId: string;
  /** Whether exactly those can see it whom it is for. */
  readonly isRight: boolean;
}

/** How the bot stands in a server. */
export interface ServerState {
  /** The permissions it was not given of those it needs. */
  readonly missing: readonly NeededPermission[];
  /** Whether it may change who sees its channels. */
  readonly mayChangeRooms: boolean;
  /** The channel where it answers without a mention; absent when there is none. */
  readonly lucy?: RoomState;
  /** The channels of agents. */
  readonly agents: readonly RoomState[];
}

/** Says whether somebody is in the server. */
type IsMember = (userId: string) => Promise<boolean>;

/** Asks Discord who is in a server, once for each person. */
function membership({ proxy }: ServerClient, guildId: string): IsMember {
  const known = new Map<string, Promise<boolean>>();
  const ask = async (userId: string): Promise<boolean> => {
    try {
      await proxy.guilds(guildId).members(userId).get();
      return true;
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
  };
  return (userId: string): Promise<boolean> => {
    const asked = known.get(userId) ?? ask(userId);
    known.set(userId, asked);
    return asked;
  };
}

/**
 * Says whether exactly those can see a channel whom it is for. Whoever is on the list and has no exception there is only
 * asked for then: that is right as long as they are not in the server, and asking for everybody would take too long.
 */
async function isRight(
  { overwrites }: SeenChannel,
  { audience: { guildId, botId, roles: rolesThere } }: ServerView,
  allowed: AccessAudience,
  isMember: IsMember,
): Promise<boolean> {
  // What the bot itself may do there is its own affair.
  const ofPeople = (all: readonly Overwrite[]): Overwrite[] => all.filter(({ id }: Overwrite): boolean => id !== botId);
  const named = new Set(
    overwrites.flatMap(({ id, type }: Overwrite): string[] => (type === OverwriteType.Member ? [id] : [])),
  );
  const isNamed = (id: string): boolean => named.has(id);
  const roles = allowed.roles.filter((id: string): boolean => rolesThere.includes(id));
  const audience = {
    guildId,
    botId,
    users: allowed.users.filter(isNamed),
    roles,
    shutOut: allowed.shutOut.filter(isNamed),
  };
  if (!sameOverwrites(ofPeople(overwrites), ofPeople(privateOverwrites(audience, 0n)))) return false;
  // Without a role that is let in, nobody has to be kept out by name.
  const unnamed = [...allowed.users, ...(roles.length ? allowed.shutOut : [])].filter(
    (id: string): boolean => id !== botId && !isNamed(id),
  );
  return !(await Promise.all(unnamed.map(isMember))).includes(true);
}

/**
 * Looks at what the bot may do in a server, and at who sees its private channels there. Nothing is changed.
 *
 * @param options Discord, the access list and which channels are the bot's.
 * @param guildId The server.
 * @returns How it stands there.
 */
export async function readServer(
  { client, access, lucyChannels, agentChannels }: ServerStateOptions,
  guildId: string,
): Promise<ServerState> {
  const chatters = access.audience(guildId, 'chat');
  const watchers = access.audience(guildId, 'status');
  const [server, lucy, agents] = await Promise.all([
    viewServer(client, guildId, { users: [], roles: [...new Set([...chatters.roles, ...watchers.roles])], shutOut: [] }),
    lucyChannels.ofGuild(guildId),
    agentChannels.all(),
  ]);
  const isMember = membership(client, guildId);
  /** How those of some channels stand that are still there. One deleted while the bot was down is still on record. */
  const roomsOf = (channelIds: readonly string[], allowed: AccessAudience): Promise<RoomState[]> =>
    Promise.all(
      server.channels
        .filter(({ id, type }: SeenChannel): boolean => type === ChannelType.GuildText && channelIds.includes(id))
        .map(async (channel: SeenChannel): Promise<RoomState> => ({
          channelId: channel.id,
          isRight: await isRight(channel, server, allowed, isMember),
        })),
    );
  const ofAgents = agents.flatMap((row: AgentChannel): string[] => (row.guildId === guildId ? [row.channelId] : []));
  const [[lucyRoom], agentRooms] = await Promise.all([
    roomsOf(lucy ? [lucy.channelId] : [], chatters),
    roomsOf(ofAgents, watchers),
  ]);
  return {
    missing: missingPermissions(server.held),
    mayChangeRooms: (server.held & (PermissionFlagsBits.ManageRoles | PermissionFlagsBits.Administrator)) !== 0n,
    lucy: lucyRoom,
    agents: agentRooms,
  };
}
