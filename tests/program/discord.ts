import {
  type ApiChannel,
  type ApiInteractionPayload,
  type ApiMember,
  type ApiMessage,
  type ApiRole,
  type ApiUser,
  buttonInteraction,
  chatInputInteraction,
  mockId,
  type OptionInputBag,
  type WorldData,
} from '@slipher/testing';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Duplex } from 'node:stream';
import { GatewayDispatchEvents, GatewayIntentBits, GatewayOpcodes } from 'seyfert';
import { z } from 'zod';
import { BOT_PERMISSIONS } from '../../src/discord/invite';
import { type PostOptions, writtenMessage } from '../fakeMessage';
import { ALICE, BOT, FakeServer } from '../fakeServer';
import type { ShownButton, ShownMessage } from '../shownMessage';
import { type Interaction, Interactions } from './interactions';
import { type Asked, listen, type LocalServer } from './localServer';
import { DiscordRefusal, Messages } from './messages';
import { type DiscordState, discordRoutes, type RegisteredCommand } from './routes';
import { WebSocketEnd } from './webSocket';

/** How often the program is to show that it is there. Discord asks for about as much. */
const HEARTBEAT_MS = 41_250;

/** When the bot joined the server. */
const JOINED = '2026-01-01T00:00:00.000Z';

const packetSchema = z.object({ op: z.number(), d: z.unknown() });
const identifySchema = z.object({ token: z.string(), intents: z.number() });
const presenceSchema = z.object({
  status: z.string(),
  activities: z.array(z.object({ type: z.number(), state: z.string().optional() })),
});

/** What stands under the bot's name. */
export type Presence = z.infer<typeof presenceSchema>;

/** What a person can do in the general channel. The program works on it on its own time. */
export interface Person {
  /**
   * Runs a slash command.
   *
   * @param command Its name, with that of its part, such as `access add`.
   * @param options The values of its options. Users and roles are given as the objects they are.
   * @returns What comes of it.
   */
  run: (command: string, options?: OptionInputBag) => Interaction;
  /**
   * Presses a button on the latest message that has it.
   *
   * @param button What is written on it.
   * @returns What comes of it.
   */
  press: (button: string) => Interaction;
}

/** Stands in for Discord: its API and its gateway, with one server. */
export class DiscordStandIn implements DiscordState {
  /** The token the program has to come with. It begins with the bot's id, as Discord's do. */
  readonly token = `${Buffer.from(BOT).toString('base64url')}.made-up.token`;
  /** Whether anyone may add the program's application to a server. */
  isPublic = false;
  /** The server with its people and channels. */
  readonly server = new FakeServer(BOT_PERMISSIONS);
  /** The messages. */
  readonly messages = new Messages(this.server, (event: string, message: ApiMessage): void =>
    this.tellOfMessage(event, message),
  );
  /** What people do with commands and buttons. */
  readonly interactions = new Interactions(this.messages);
  /** The commands the server has. */
  commands: RegisteredCommand[] = [];
  /** What stands under the bot's name, once the program has said it. */
  presence?: Presence;
  /** How many of the next messages Discord posts and then says that it failed. */
  lost = 0;
  /** The program's connection to the gateway; none while it is not connected. */
  private connection?: WebSocketEnd;
  /** The number of the latest event. */
  private sequence = 0;
  /** What the program wants to be told of, as it said when it connected. */
  private intents = 0;

  private constructor(
    /** Told what must not happen, such as a request nobody planned. */
    private readonly failed: (what: string) => void,
  ) {}

  /**
   * Starts it.
   *
   * @param failed Told what must not happen, such as a request nobody planned.
   * @returns The stand-in and its server.
   */
  static async start(failed: (what: string) => void): Promise<{ discord: DiscordStandIn; server: LocalServer }> {
    const discord = new DiscordStandIn(failed);
    const answer = discordRoutes(discord);
    const server = await listen((asked: Asked, response: ServerResponse): void => {
      const [status, body] = discord.outcome(asked, answer);
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(body && JSON.stringify(body));
    }, failed);
    server.server.on('upgrade', (request: IncomingMessage, socket: Duplex): void => {
      discord.connect(socket, z.string().parse(request.headers['sec-websocket-key']));
    });
    const close = async (): Promise<void> => {
      discord.connection?.drop();
      await server.close();
    };
    return { discord, server: { ...server, close } };
  }

  /**
   * Has someone write a message.
   *
   * @param content What they write.
   * @param options Who writes it and what comes with it, as in `tests/fakeMessage.ts`; with the roles they have in the
   *   server when it names none.
   * @returns The id of the message.
   */
  async post(content: string, options: PostOptions = {}): Promise<string> {
    const { author = ALICE } = options;
    const { message, member } = writtenMessage(this.server, content, {
      at: Date.now(),
      roles: [...this.server.rolesOf(author.id)],
      ...options,
    });
    await this.server.write(message);
    this.tellOfMessage(GatewayDispatchEvents.MessageCreate, message, member);
    return message.id;
  }

  /**
   * Lets a person use the program.
   *
   * @param user The person.
   * @returns What they can do.
   */
  as(user: ApiUser): Person {
    const { server, messages } = this;
    const { general: channel, guild } = server;
    const who = { user, channel, guildId: guild.id, applicationId: BOT, member: { roles: [...server.rolesOf(user.id)] } };
    return {
      run: (command: string, options?: OptionInputBag): Interaction => {
        const [name = '', subcommand] = command.split(' ');
        const { id, options: parts = [] } = this.command(name);
        const declared = subcommand === undefined ? parts : parts.find((part) => part.name === subcommand)?.options ?? [];
        const optionTypes = Object.fromEntries(declared.map((option) => [option.name, option.type]));
        const payload = chatInputInteraction({ ...who, name, subcommand, options, optionTypes });
        return this.interact({ ...payload, data: { ...payload.data, id } });
      },
      press: (button: string): Interaction => {
        const isIt = ({ label }: ShownButton): boolean => label === button;
        const on = messages.shown(channel.id).findLast(({ buttons }: ShownMessage): boolean => buttons.some(isIt));
        const customId = on?.buttons.find(isIt)?.customId;
        if (!on || customId === undefined) throw new Error(`There is no button "${button}" to press.`);
        return this.interact(buttonInteraction({ ...who, customId, message: messages.find(on.id) }));
      },
    };
  }

  /** The answer to a request: its status and what is in it. */
  private outcome(asked: Asked, answer: (asked: Asked) => object | undefined): [status: number, body?: object] {
    try {
      const body = answer(asked);
      if (this.lost > 0 && asked.method === 'POST' && /\/channels\/\d+\/messages$/.test(asked.path)) {
        this.lost--;
        return [500, { code: 0, message: 'Internal Server Error' }];
      }
      return body ? [200, body] : [204];
    } catch (error) {
      if (error instanceof DiscordRefusal) return [error.status, { code: error.code, message: error.message }];
      this.failed(`${asked.method} ${asked.path}: ${String(error)}`);
      return [501, { code: 0, message: 'The test does not provide this.' }];
    }
  }

  private command(name: string): RegisteredCommand {
    const command = this.commands.find((registered: RegisteredCommand): boolean => registered.name === name);
    if (!command) throw new Error(`The server has no command /${name}.`);
    return command;
  }

  private interact(payload: ApiInteractionPayload): Interaction {
    const id = mockId({ at: Date.now() });
    const told = { ...payload, id, token: `made-up-token-of-${id}` };
    const interaction = this.interactions.begin(told);
    this.tell(GatewayDispatchEvents.InteractionCreate, told);
    return interaction;
  }

  /** Tells the program of something, when it is connected. */
  private tell(event: string, data: object): void {
    this.connection?.send(JSON.stringify({ op: GatewayOpcodes.Dispatch, t: event, s: ++this.sequence, d: data }));
  }

  /** Tells the program of a message, if it wants to hear of those in servers or of direct ones. */
  private tellOfMessage(event: string, message: ApiMessage, member?: object): void {
    const { DirectMessages, GuildMessages } = GatewayIntentBits;
    if (this.intents & (message.guild_id === undefined ? DirectMessages : GuildMessages)) {
      this.tell(event, { ...message, member });
    }
  }

  private connect(socket: Duplex, key: string): void {
    const connection = new WebSocketEnd(socket, key, (text: string): void => this.hear(connection, text));
    this.connection = connection;
    socket.on('close', (): void => {
      if (this.connection === connection) this.connection = undefined;
    });
    connection.send(JSON.stringify({ op: GatewayOpcodes.Hello, d: { heartbeat_interval: HEARTBEAT_MS } }));
  }

  private hear(connection: WebSocketEnd, text: string): void {
    const { op, d } = packetSchema.parse(JSON.parse(text));
    switch (op) {
      case GatewayOpcodes.Heartbeat:
        connection.send(JSON.stringify({ op: GatewayOpcodes.HeartbeatAck }));
        break;
      case GatewayOpcodes.Identify: {
        const { token, intents } = identifySchema.parse(d);
        if (token !== `Bot ${this.token}`) this.failed('The program identified with another token.');
        this.intents = intents;
        this.welcome();
        break;
      }
      case GatewayOpcodes.PresenceUpdate:
        this.presence = presenceSchema.parse(d);
        break;
      default:
        this.failed(`The gateway of the test does not know the operation ${op}.`);
    }
  }

  /** Tells the program who it is and names its server. */
  private welcome(): void {
    const { world, botUser } = this.server.world();
    const { id, name, owner_id: ownerId } = this.server.guild;
    const { roles, channels, members }: WorldData = world.build();
    this.tell(GatewayDispatchEvents.Ready, {
      v: 10,
      user: botUser,
      application: { id: BOT, flags: 0 },
      guilds: [{ id, unavailable: true }],
      session_id: 'made-up-session',
      resume_gateway_url: 'wss://gateway.discord.gg',
    });
    this.tell(GatewayDispatchEvents.GuildCreate, {
      id,
      name,
      owner_id: ownerId,
      joined_at: JOINED,
      unavailable: false,
      large: false,
      member_count: members.length,
      roles: roles.map(({ role }: { role: ApiRole }): ApiRole => role),
      // The one thread of the server is private, and the bot is not in it.
      channels: channels.filter(({ guild_id: guildId, type }: ApiChannel): boolean => guildId === id && type === 0),
      members: members.map(({ member }: { member: ApiMember }) => member).filter(({ user }: ApiMember) => user.id === BOT),
      threads: [],
      emojis: [],
      stickers: [],
      features: [],
      voice_states: [],
      presences: [],
    });
  }
}
