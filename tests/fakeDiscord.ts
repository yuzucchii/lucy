import {
  type ApiChannel,
  type ApiRole,
  type ApiUser,
  createMockBot,
  type InspectedMessage,
  type MockBot,
  type ReactionView,
  Routes,
  type UploadedFile,
  type WorldGuild,
} from '@slipher/testing';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { type Command, type ContextMenuCommand, LogLevels, type UsingClient } from 'seyfert';
import { z } from 'zod';
import { createClient } from '../src/client';
import {
  DEFAULT_SOUL_PATH,
  DEFAULT_TOOL_REASONING_EFFORT,
  SKILLS_FOLDER,
  SOUL_EXAMPLE_FILE,
  SOULS_FOLDER,
} from '../src/config';
import { stopServices } from '../src/lifecycle';
import type { Complete } from '../src/llm/gateway';
import type { GrantableLevel } from '../src/models/accessEntry';
import { createServices, type ServiceOptions, type Services } from '../src/services';
import { thinkTool } from '../src/tools/think';
import type { OwnTool } from '../src/tools/tool';
import { type HandlerFolders, handlerFolders, handlerLoader } from './botHandlers';
import { type FakeFile, type FakeFiles, fakeFiles, type SentFile } from './fakeFiles';
import { type PostOptions, writtenMessage } from './fakeMessage';
import { type FakeModel, fakeModel, type FakeRequest } from './fakeModel';
import { type Person, person, type PersonOptions } from './fakePerson';
import { ALICE, BOB, BOT, FakeServer, OWNER } from './fakeServer';
import { readShown, type ShownMessage } from './shownMessage';
import { UnderWay } from './underWay';

export * from './fakeFiles';
export * from './fakeMessage';
export * from './fakeModel';
export * from './fakePerson';
export * from './fakeServer';
export * from './shownMessage';

/** Who besides the owner may use the bot unless a test says otherwise. */
const MEMBERS: readonly (readonly [ApiUser, GrantableLevel])[] = [
  [ALICE, 'member'],
  [BOB, 'member'],
];

/** The model the bot under test asks when a question takes thinking. */
export const DEEP_MODEL = 'fake/deep';

/** What the bot said in a message, as it told Discord. */
const sentMessageSchema = z.object({
  content: z.string(),
  allowed_mentions: z.unknown(),
  components: z.array(z.unknown()).optional(),
  flags: z.number().optional(),
});

/** What the bot said in a message. */
export type SentMessage = z.infer<typeof sentMessageSchema>;

/** What is read of Discord's answer to a new message. */
const createdSchema = z.object({ id: z.string() });

/** Who does something, and where. */
export interface Source {
  /** Who does it. */
  user: ApiUser;
  /** The server it happens in. */
  guildId: string;
  /** The channel it happens in. */
  channel: ApiChannel;
}

/** What a test can set. Whatever is absent is as in a new installation, on a fake network. */
export interface SetupOptions
  extends Partial<Omit<ServiceOptions, 'model' | 'soul' | 'skillsPath' | 'ownerId' | 'databasePath'>> {
  /** The database file; a new one when absent. `:memory:` cannot be started again. */
  databasePath?: string;
  /** The bot's owner, or undefined for none; {@link OWNER} when absent. */
  ownerId?: string | undefined;
  /** Another model than the fake, such as the gateway's own client on a fake network. */
  complete?: Complete;
  /** The folder of the ready-made personalities; that of the project when absent. */
  presetsPath?: string;
  /** Who is allowed besides the owner; {@link ALICE} and {@link BOB} as members when absent. */
  allowed?: readonly (readonly [ApiUser, GrantableLevel])[];
  /** `false`: options beyond their declared limits are passed on, to test what the bot does with them. */
  validateOptions?: boolean;
  /** Gives the bot a role with these permissions, besides what everyone may do. */
  botPermissions?: bigint;
  /** Commands and menus a test brings along, besides those in the folder. */
  moreCommands?: readonly (new () => Command | ContextMenuCommand)[];
  /** Other folders of commands, components or events than the bot's own. */
  handlers?: Partial<HandlerFolders>;
}

/** What is new each time the bot starts. */
interface RunningBot {
  /** The bot under test and the mock's own ways to act on it. Another one after a restart. */
  bot: MockBot;
  /** The bot's client, with its services. Another one after a restart. */
  client: UsingClient;
  /** The bot's own services, to look into what it stored. Others after a restart. */
  services: Services;
}

/** A fake server with the bot on it. */
export interface TestWorld extends RunningBot {
  /** The one server. */
  guild: WorldGuild;
  /** A channel everyone can read. */
  general: ApiChannel;
  /** A channel only the staff role can read. */
  staff: ApiChannel;
  /** The role that can read the staff channel. */
  staffRole: ApiRole;
  /** A private thread of the general channel. */
  privateThread: ApiChannel;
  /** The people and channels of the server, and what changes about them while the bot runs. */
  server: FakeServer;
  /** The fake model and what it was asked. */
  model: FakeModel;
  /**
   * The names of Malachite's tools that the model was offered in a request, which are all but the bot's own: in the
   * latest one when absent. Throws when the model was not asked.
   */
  malachiteTools: (request?: FakeRequest) => string[];
  /**
   * Has someone write a chat message and gives back its id once the bot is done with it. While the bot is stopped it
   * hears nothing of it, and Discord keeps the message.
   */
  post: (content: string, options?: PostOptions) => Promise<string>;
  /** Tells the bot of a message of its own, as Discord does with every message; the mock leaves that out. */
  echo: (messageId: string) => Promise<void>;
  /** Uploads a file, to be sent with a message or given to a command. The bot can fetch it. */
  file: (file: FakeFile) => SentFile;
  /** What the bot fetches files with: it gives those of {@link TestWorld.file} unless the test has set another. */
  fetch: typeof fetch;
  /** Lets a person use the bot: run commands, press buttons, choose, send forms and use menus. */
  as: (user: ApiUser, options?: PersonOptions) => Person;
  /**
   * What the bot has said in channels since it was started last, message by message: with the text, buttons and pings of
   * its last edit, and without those it has taken away. Answers to commands and buttons are not among them.
   */
  sent: () => SentMessage[];
  /** The bot's messages in a channel as they stand now, but for those that only one person sees. */
  shown: (channelId: string) => ShownMessage[];
  /** The same for the bot's direct messages with a person. */
  direct: (userId: string) => ShownMessage[];
  /** The emoji the bot has on a message now. */
  reactions: (messageId: string) => string[];
  /** Has the bot do what it does once it is connected to Discord. A test that needs it says so. */
  start: () => Promise<void>;
  /**
   * Stops the bot, once it is done with what people have begun, and starts it again, connected, on the same server and
   * the same database. `bot`, `client` and `services` are new ones afterwards. What `meanwhile` does happens while the
   * bot is stopped. An answer that is held and does not hear of the stop has to be released.
   */
  restart: (meanwhile?: () => void | Promise<void>) => Promise<void>;
  /** Stops the bot for good, once it is done with what people have begun. */
  close: () => Promise<void>;
  /** Where this world's personality files are. */
  soulFiles: ServiceOptions['soul'];
  /** The folder of this world's profiles. */
  profilesPath: string;
  /** This world's database file. */
  databasePath: string;
}

/** A path in a new folder that is this test's own. */
function ownPath(name: string): string {
  return join(mkdtempSync(join(tmpdir(), 'lucy-')), name);
}

/**
 * The whole bot on a fake Discord, with a fake model. Its commands, menus, components and events are those in their
 * folders, as Seyfert finds them.
 *
 * @param options What is to be different from a new installation.
 * @returns The fake server, the bot and ways to act on them.
 */
export async function setup(options: SetupOptions = {}): Promise<TestWorld> {
  const {
    validateOptions,
    allowed = MEMBERS,
    botPermissions,
    complete,
    moreCommands = [],
    presetsPath = resolve(__dirname, '..', SOULS_FOLDER),
    handlers,
    ...given
  } = options;
  const server = new FakeServer(botPermissions);
  const model = fakeModel();
  const files: FakeFiles = fakeFiles();
  const underWay = new UnderWay();
  const { fetch: network = files.fetch } = given;
  const folders: HandlerFolders = { ...handlerFolders(), ...handlers };
  const serviceOptions: ServiceOptions = {
    databasePath: ownPath('bot.db'),
    profilesPath: ownPath('profiles'),
    // Never the project's own SOUL.md: each bot gets an empty directory and the shipped starter.
    soul: {
      path: ownPath(DEFAULT_SOUL_PATH),
      examplePath: resolve(__dirname, '..', SOUL_EXAMPLE_FILE),
      presetsPath,
    },
    skillsPath: resolve(__dirname, '..', SKILLS_FOLDER),
    ownerId: OWNER.id,
    timeZone: 'UTC',
    ...given,
    fetch: network,
    model: {
      complete: complete ?? model.complete,
      toolReasoningEffort: DEFAULT_TOOL_REASONING_EFFORT,
      deepModel: DEEP_MODEL,
    },
  };

  /** Makes a bot on what the server and the database hold. */
  const boot = async (): Promise<RunningBot> => {
    const client = createClient();
    const services = await createServices(client, serviceOptions);
    const { world, botUser } = server.world();
    const running = Object.assign(client, { services });
    // Seyfert says of each folder that it has loaded it, which would hide what a test prints.
    const { level } = client.logger;
    client.logger.level = LogLevels.Warn;
    const bot = await createMockBot({
      validateOptions,
      client: running,
      world,
      botUser,
      commands: [...moreCommands],
      commandsDir: folders.commands,
      componentsDir: folders.components,
      eventsDir: folders.events,
      loadModule: handlerLoader(folders),
      storeUpload: ({ filename, contentType, data }: UploadedFile): string =>
        files.put({ name: filename, contentType, data: new Uint8Array(data) }).url,
      onCommandError: 'throw',
    });
    // The mock would otherwise load a command only once somebody runs it.
    await bot.commandSchemas();
    client.logger.level = level;
    await server.attach(bot);
    return { bot, client: running, services };
  };

  const first = await boot();
  const { ownerId, databasePath, profilesPath } = serviceOptions;
  // Without an owner there is nobody who could allow anyone.
  if (ownerId !== undefined) {
    for (const [user, level] of allowed) {
      await first.services.access.save(ownerId, { kind: 'user', id: user.id }, { level });
    }
  }

  const post = async (content: string, posted: PostOptions = {}): Promise<string> => {
    const { message, member } = writtenMessage(server, content, posted);
    await underWay.add(`a message of ${message.author.username}`, server.write(message, member));
    return message.id;
  };

  const echo = async (messageId: string): Promise<void> => {
    const message = server.message(messageId);
    const { guild_id: guildId } = server.channel(message.channel_id);
    // The mock has the message already, so it is only told to the bot.
    await server.running().emit('MESSAGE_CREATE', { ...message, guild_id: guildId }, { updateCache: false });
  };

  const malachiteTools = (request: FakeRequest | undefined = model.requests.at(-1)): string[] => {
    if (!request) throw new Error('The model was not asked.');
    const { messages, web, reminders } = world.services.ownTools;
    const own = [thinkTool, ...messages, ...web, ...reminders].map(({ definition }: OwnTool): string => definition.name);
    return (request.options?.tools ?? []).flatMap(({ name }: { name: string }) => (own.includes(name) ? [] : [name]));
  };

  const shown = (channelId: string): ShownMessage[] =>
    world.bot
      .inspectChannel(server.channel(channelId).id)
      .messages.filter(
        ({ payload, visibility, deleted }: InspectedMessage): boolean =>
          payload.author.id === BOT && visibility === 'public' && !deleted,
      )
      .map(({ payload }: InspectedMessage): ShownMessage => readShown(payload));

  const sent = (): SentMessage[] => {
    const { bot } = world;
    const said = new Map<string, SentMessage>();
    for (const { body, response, error } of bot.restCalls(Routes.createMessage)) {
      // One that Discord refused is nowhere; one that is still on its way is not there yet.
      const { data: created } = createdSchema.safeParse(response);
      if (error === undefined && created) said.set(created.id, sentMessageSchema.parse(body));
    }
    for (const { body, params, error } of bot.restCalls(Routes.editMessage)) {
      const before = said.get(params.messageId);
      if (error === undefined && before) said.set(params.messageId, { ...before, ...sentMessageSchema.partial().parse(body) });
    }
    for (const { params, error } of bot.restCalls(Routes.deleteMessage)) {
      if (error === undefined) said.delete(params.messageId);
    }
    return [...said.values()];
  };

  const start = async (): Promise<void> => {
    await world.bot.emit('botReady', { username: 'helper' });
  };

  /** Stops the bot as the program does, and lets everything end that still runs. */
  const stop = async (): Promise<void> => {
    await stopServices(world.services);
    await underWay.settle();
  };

  const world: TestWorld = {
    ...first,
    guild: server.guild,
    general: server.general,
    staff: server.staff,
    staffRole: server.staffRole,
    privateThread: server.privateThread,
    server,
    model,
    malachiteTools,
    post,
    echo: (messageId: string): Promise<void> => underWay.add(`the message ${messageId}`, echo(messageId)),
    file: files.put,
    fetch: network,
    as: (user: ApiUser, how?: PersonOptions): Person => person(server, underWay, user, how),
    sent,
    shown,
    direct: (userId: string): ShownMessage[] => shown(server.directChannel(userId)),
    reactions: (messageId: string): string[] =>
      world.bot.world.all
        .reaction({ messageId })
        .filter(({ me }: ReactionView): boolean => me)
        .map(({ emoji }: ReactionView): string => emoji),
    start,
    restart: async (meanwhile: () => void | Promise<void> = (): void => undefined): Promise<void> => {
      if (databasePath === ':memory:') throw new Error('A database in memory is gone once the bot stops.');
      await stop();
      server.detach();
      await world.bot.close();
      await meanwhile();
      Object.assign(world, await boot());
      await start();
    },
    close: async (): Promise<void> => {
      await stop();
      await world.bot.close();
    },
    soulFiles: serviceOptions.soul,
    profilesPath,
    databasePath,
  };
  return world;
}
