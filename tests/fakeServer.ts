import {
  type ApiChannel,
  apiChannel,
  apiError,
  apiMember,
  type ApiMember,
  type ApiMessage,
  type ApiRole,
  type ApiUser,
  apiUser,
  DiscordErrors,
  type MockBot,
  mockWorld,
  resetMockIds,
  Routes,
  type WorldBuilder,
  type WorldData,
  type WorldGuild,
} from '@slipher/testing';
import { z } from 'zod';
import { id } from './helpers';

/** The bot's user id. */
export const BOT = '700000000000000001';
/** A member without roles. */
export const ALICE = apiUser({ id: '800000000000000001', username: 'alice' });
/** A member of the staff. */
export const BOB = apiUser({ id: '800000000000000002', username: 'bob' });
/** The bot's owner: the Discord user id the bot under test is configured with. */
export const OWNER = apiUser({ id: '800000000000000003', username: 'owner' });

/** A member of the server who was never allowed to use the bot. */
export const STRANGER = apiUser({ id: '800000000000000004', username: 'stranger' });

const VIEW_AND_HISTORY = String((1n << 10n) | (1n << 16n));

/** When the bot joined the server. */
const JOINED = '2026-01-01T00:00:00.000Z';

/** Where Discord tells which slash commands an app has registered for all servers. */
const GLOBAL_COMMANDS = /\/applications\/\d+\/commands$/;

/** The same for the commands of one server. */
const SERVER_COMMANDS = /\/applications\/\d+\/guilds\/\d+\/commands$/;

/** The body that registers commands. */
const commandsSchema = z.array(z.looseObject({ name: z.string() }));

/** What Discord answers when someone takes no direct messages from the bot. */
const CANNOT_MESSAGE = { status: 403, code: 50007, message: 'Cannot send messages to this user' };

/** The body that opens a channel for direct messages. */
const recipientSchema = z.object({ recipient_id: z.string() });

// The fake Discord gives out ids of this day, one after the other: whatever is written later has a higher id, and all
// of it is later than the messages of `id()`.
resetMockIds(Date.UTC(2026, 0, 2) - Date.UTC(2020, 0, 1));

/**
 * The fake server, with its people, channels and messages. It is what Discord knows: it stays as it is while the bot
 * is stopped, and the bot learns of a change only as Discord would tell it.
 */
export class FakeServer {
  /** The one server. */
  readonly guild: WorldGuild;
  /** A channel everyone can read. */
  readonly general: ApiChannel;
  /** A channel only the staff role can read. */
  readonly staff: ApiChannel;
  /** The role that can read the staff channel. */
  readonly staffRole: ApiRole;
  /** A private thread of the general channel, with Bob in it. */
  readonly privateThread: ApiChannel;
  /** Everything there is: that of the running bot, or what the last one left behind. */
  private state: WorldData;
  /** The bot that runs on this server; none while it is stopped. */
  private bot?: MockBot;
  /** The channel for direct messages with each person. */
  private readonly direct = new Map<string, string>();
  /** The slash commands the server has. */
  private commands: z.infer<typeof commandsSchema> = [];
  /** The people who take no direct messages. */
  private readonly closed = new Set<string>();

  /**
   * @param botPermissions What a role of the bot's own allows it, besides what everyone may do; no such role when absent.
   */
  constructor(botPermissions: bigint | undefined) {
    const world = mockWorld();
    world.botUser({ id: BOT, username: 'helper' });
    this.guild = world.registerGuild();
    const { id: guildId } = this.guild;
    this.general = world.registerChannel(guildId, { name: 'general' });
    this.staffRole = world.registerRole(guildId, { name: 'staff' });
    this.staff = world.registerChannel(guildId, {
      name: 'staff',
      overwrites: [
        { id: guildId, type: 'role', deny: VIEW_AND_HISTORY },
        { id: this.staffRole.id, type: 'role', allow: VIEW_AND_HISTORY },
      ],
    });
    // The mock seeds no permissions for @everyone by itself.
    world.registerRole(guildId, { id: guildId, name: '@everyone', permissions: VIEW_AND_HISTORY });
    world.registerMember(guildId, { user: ALICE });
    world.registerMember(guildId, { user: BOB, roles: [this.staffRole.id] });
    world.registerMember(guildId, { user: OWNER });
    world.registerMember(guildId, { user: STRANGER });
    const botRoles =
      botPermissions === undefined
        ? []
        : [world.registerRole(guildId, { name: 'helper', permissions: String(botPermissions) }).id];
    world.registerBotMember(guildId, { roles: botRoles });
    this.privateThread = world.registerThread(this.general.id, { name: 'surprise', type: 12 });
    world.registerThreadMember(this.privateThread.id, BOB.id);
    // History from before the bot started, only reachable through the REST backfill.
    world.registerMessage(this.general.id, {
      id: id(1),
      author: BOB,
      content: 'The wifi password for the office is *correct-horse*',
    });
    this.state = world.build();
    for (const user of [ALICE, BOB, OWNER, STRANGER]) this.openDirect(user);
  }

  /**
   * Puts everything there is into a world for the next bot.
   *
   * @returns The world, and the bot as a user of it.
   */
  world(): { world: WorldBuilder; botUser: ApiUser } {
    const world = mockWorld();
    const users = this.state.users.filter((user: ApiUser): boolean => user.id !== BOT);
    Object.assign(world.build(), { ...this.state, users });
    return { world, botUser: world.botUser({ id: BOT, username: 'helper' }) };
  }

  /**
   * Gives the bot that runs on this server.
   *
   * @returns The bot. Throws while it is stopped: nobody can use it then.
   */
  running(): MockBot {
    if (!this.bot) throw new Error('The bot is stopped, so nobody can use it.');
    return this.bot;
  }

  /**
   * Has a bot that was made with {@link FakeServer.world} work on this server.
   *
   * @param bot The bot.
   * @returns Once what happens here reaches it.
   */
  async attach(bot: MockBot): Promise<void> {
    this.bot = bot;
    await bot.seed((world: WorldBuilder): void => {
      this.state = world.build();
    });
    // The bot has them now. Left here they would come back whenever a test seeds more.
    Object.assign(this.state, { reactions: [], pins: [], threadMembers: [], bans: [] });
    // An app of today registers its commands in each server.
    bot.rest.intercept('GET', GLOBAL_COMMANDS, (): object[] => []);
    bot.rest.intercept('GET', SERVER_COMMANDS, (): object[] => this.commands);
    bot.rest.intercept('PUT', SERVER_COMMANDS, ({ body }: { body?: unknown }): object[] => {
      this.commands = commandsSchema.parse(body).map((command, i) => ({ ...command, id: id(9_000 + i) }));
      return this.commands;
    });
    bot.rest.intercept(Routes.createDm, ({ body }: { body?: unknown }): object => {
      const { recipient_id: userId } = recipientSchema.parse(body);
      const user = this.state.users.find((candidate: ApiUser): boolean => candidate.id === userId);
      const channel = this.state.channels.find(({ id: channelId }: ApiChannel) => channelId === this.direct.get(userId));
      if (!user || !channel) return apiError(DiscordErrors.UnknownUser);
      return { ...channel, recipients: [user] };
    });
    bot.rest.fail(Routes.createMessage, CANNOT_MESSAGE, {
      when: (_: unknown, { channelId }: Record<string, string>): boolean => this.isRefused(channelId),
    });
    bot.rest.fail(Routes.fetchThreadMember, DiscordErrors.UnknownMember, {
      when: (_: unknown, { userId }: Record<string, string>): boolean => userId !== undefined && !this.isMember(userId),
    });
  }

  /** Keeps what is there when the bot stops, while it is still open. */
  detach(): void {
    const { world } = this.running();
    const { reactions, pins, threadMembers, bans } = world.snapshot();
    const webhooks = world.all.webhook();
    this.state = structuredClone({ ...this.state, reactions, pins, threadMembers, bans, webhooks });
    this.bot = undefined;
  }

  /**
   * Finds a channel, a thread or a channel for direct messages.
   *
   * @param channelId Its id.
   * @returns The channel.
   */
  channel(channelId: string): ApiChannel {
    const channel = this.state.channels.find((candidate: ApiChannel): boolean => candidate.id === channelId);
    if (!channel) throw new Error(`The fake server has no channel ${channelId}.`);
    return channel;
  }

  /**
   * Finds a message, whoever wrote it.
   *
   * @param messageId Its id.
   * @returns The message as Discord gives it now, after edits.
   */
  message(messageId: string): ApiMessage {
    const message = this.findMessage(messageId);
    if (!message) throw new Error(`The fake server has no message ${messageId}.`);
    return message;
  }

  /**
   * Has a person write a message. While the bot is stopped nobody tells it, and later it can only ask for it.
   *
   * @param message The message as Discord gives it, now to the bot and later to whoever asks for it.
   * @param member The roles and flags the author has in the server, which only the bot is told; absent in direct messages.
   * @returns Once the bot is done with it.
   */
  async write(message: ApiMessage, member?: object): Promise<void> {
    if (!this.bot) {
      const sequence = (this.state.messageSequence ?? 0) + 1;
      this.state.messageSequence = sequence;
      this.state.messages.push({ channelId: message.channel_id, message, sequence });
      return;
    }
    const event = member ? { ...message, member } : { ...message };
    const told = this.bot.emit('MESSAGE_CREATE', event).then((): void => undefined);
    // The mock has stored the message by now, without what it knows nothing of, such as its type and how long a voice
    // message is. The bot hears of it only after this. When it is not there, it was refused, and `told` says why.
    const stored = this.findMessage(message.id);
    if (stored) Object.assign(stored, message);
    await told;
  }

  /**
   * Finds the channel in which the bot and a person write to each other directly.
   *
   * @param userId The person.
   * @returns The id of the channel.
   */
  directChannel(userId: string): string {
    const channelId = this.direct.get(userId);
    if (channelId === undefined) throw new Error(`The fake server does not know the user ${userId}.`);
    return channelId;
  }

  /**
   * Finds somebody Discord knows, in the server or not.
   *
   * @param userId The person.
   * @returns They, or undefined when there is nobody of that id.
   */
  user(userId: string): ApiUser | undefined {
    return this.state.users.find((known: ApiUser): boolean => known.id === userId);
  }

  /**
   * Says which roles a person has.
   *
   * @param userId The person.
   * @returns The ids of the roles; none for someone who is not in the server.
   */
  rolesOf(userId: string): readonly string[] {
    return this.find(userId)?.member.roles ?? [];
  }

  /**
   * Adds a person to the server, or has one who left come back.
   *
   * @param user The person.
   * @param roles The ids of their roles.
   */
  join(user: ApiUser, roles: readonly string[] = []): void {
    this.leave(user);
    if (!this.state.users.some((known: ApiUser): boolean => known.id === user.id)) this.state.users.push(user);
    if (!this.direct.has(user.id)) this.openDirect(user);
    this.state.members.push({ guildId: this.guild.id, member: apiMember({ user, roles: [...roles] }) });
  }

  /**
   * Has a person leave the server.
   *
   * @param user The person.
   */
  leave(user: ApiUser): void {
    this.state.members = this.state.members.filter(({ member }: { member: ApiMember }) => member.user.id !== user.id);
  }

  /**
   * Gives a person other roles.
   *
   * @param user The person, who is in the server.
   * @param roles The ids of all the roles they have from now on.
   */
  setRoles(user: ApiUser, roles: readonly string[]): void {
    const entry = this.find(user.id);
    if (!entry) throw new Error(`${user.username} is not in the fake server.`);
    // Another object, because the bot may hold the one it was given.
    entry.member = { ...entry.member, roles: [...roles] };
  }

  /**
   * Deletes a role: nobody has it any more and no channel has an exception for it. While the bot is stopped nobody
   * tells it.
   *
   * @param role The role.
   * @returns Once the bot is done with it.
   */
  async deleteRole({ id: roleId }: Pick<ApiRole, 'id'>): Promise<void> {
    const { id: guildId } = this.guild;
    const isOther = ({ id: other }: { id: string }): boolean => other !== roleId;
    this.state.roles = this.state.roles.filter(({ role }: { role: ApiRole }): boolean => isOther(role));
    for (const { member } of [...this.state.members]) {
      if (member.roles.includes(roleId)) {
        this.setRoles(member.user, member.roles.filter((other: string): boolean => other !== roleId));
      }
    }
    for (const channel of this.state.channels) {
      channel.permission_overwrites = channel.permission_overwrites?.filter(isOther);
    }
    if (!this.bot) return;
    const { client } = this.bot;
    // The mock has no way to follow this event, so what it would do is done here.
    await this.bot.emit('GUILD_ROLE_DELETE', { guild_id: guildId, role_id: roleId }, { updateCache: false });
    await client.cache.roles?.remove(roleId, guildId);
  }

  /**
   * Has Discord name the server to the bot with all its roles, as it does after connecting.
   *
   * @returns Once the bot is done with it.
   */
  async announce(): Promise<void> {
    const { id: guildId, name } = this.guild;
    const roles = this.state.roles.flatMap((entry: WorldData['roles'][number]): ApiRole[] =>
      entry.guildId === guildId ? [entry.role] : [],
    );
    const channels = this.state.channels.filter((channel: ApiChannel): boolean => channel.guild_id === guildId);
    const server = { id: guildId, name, joined_at: JOINED, unavailable: false, roles, channels };
    await this.running().emit('RAW_GUILD_CREATE', server, { updateCache: false });
  }

  /**
   * Has a person take no direct messages from now on.
   *
   * @param user The person.
   */
  closeDirect(user: ApiUser): void {
    this.closed.add(user.id);
  }

  private find(userId: string): WorldData['members'][number] | undefined {
    return this.state.members.find(({ member }: { member: ApiMember }): boolean => member.user.id === userId);
  }

  private findMessage(messageId: string): ApiMessage | undefined {
    return this.state.messages.find(({ message }: { message: ApiMessage }) => message.id === messageId)?.message;
  }

  private isMember(userId: string): boolean {
    return this.find(userId) !== undefined;
  }

  /** Whether a channel is one for direct messages in which the bot cannot write: Discord wants a server in common. */
  private isRefused(channelId: string | undefined): boolean {
    const [userId] = [...this.direct].find(([, direct]: [string, string]): boolean => direct === channelId) ?? [];
    return userId !== undefined && (this.closed.has(userId) || !this.isMember(userId));
  }

  /** Discord always gives the same channel for the same person, so there is one from the start. */
  private openDirect({ id: userId }: ApiUser): void {
    const channel = apiChannel({ guildId: null, type: 1 });
    this.state.channels.push(channel);
    this.direct.set(userId, channel.id);
  }
}
