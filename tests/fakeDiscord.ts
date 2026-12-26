import {
  type ApiChannel,
  type ApiRole,
  type ApiUser,
  apiUser,
  createMockBot,
  type MockBot,
  mockWorld,
  Routes,
  type WorldGuild,
} from '@slipher/testing';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { UsingClient } from 'seyfert';
import { z } from 'zod';
import { createClient } from '../src/client';
import AccessCommand from '../src/commands/access';
import AgentsCommand from '../src/commands/agents';
import AskCommand from '../src/commands/ask';
import InitCommand from '../src/commands/init';
import MlcCommand from '../src/commands/mlc';
import ProfileCommand from '../src/commands/profile';
import PushCommand from '../src/commands/push';
import SoulCommand from '../src/commands/soul';
import SpawnCommand from '../src/commands/spawn';
import SpawnedCommand from '../src/commands/spawned';
import ApprovalAnswer from '../src/components/approvalAnswer';
import MalachiteConfirm from '../src/components/malachiteConfirm';
import SoulEdit from '../src/components/soulEdit';
import { DEFAULT_SOUL_PATH, DEFAULT_TOOL_REASONING_EFFORT, SKILLS_FOLDER, SOUL_EXAMPLE_FILE } from '../src/config';
import botReady from '../src/events/botReady';
import channelDelete from '../src/events/channelDelete';
import guildCreate from '../src/events/guildCreate';
import rawGuildCreate from '../src/events/rawGuildCreate';
import messageCreate from '../src/events/messageCreate';
import messageDelete from '../src/events/messageDelete';
import messageDeleteBulk from '../src/events/messageDeleteBulk';
import messageUpdate from '../src/events/messageUpdate';
import threadDelete from '../src/events/threadDelete';
import type { ChatMessage, Complete, CompletionOptions, ModelReply, ModelToolCall } from '../src/llm/gateway';
import type { MlcCli } from '../src/malachite/cli';
import type { Malachite } from '../src/malachite/client';
import type { GitPush } from '../src/malachite/push';
import type { Shell } from '../src/malachite/shell';
import type { GrantableLevel } from '../src/models/allowedUser';
import { EXTRACTION_INSTRUCTIONS } from '../src/profiles/learner';
import { createServices, type ServiceOptions, type Services } from '../src/services';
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

/** Who besides the owner may use the bot unless a test says otherwise. */
const MEMBERS: readonly (readonly [ApiUser, GrantableLevel])[] = [
  [ALICE, 'member'],
  [BOB, 'member'],
];

/** What the model is given to read for details. */
export const materialSchema = z.object({
  already_noted: z.record(z.string(), z.array(z.string())),
  messages: z.array(z.object({ message_id: z.string(), author_id: z.string(), text: z.string() })),
});

/** The messages of one request for details. */
export type Material = z.infer<typeof materialSchema>;

/** What the bot posted through Discord's create message endpoint. */
const sentMessageSchema = z.object({
  content: z.string(),
  allowed_mentions: z.unknown(),
  components: z.array(z.unknown()).optional(),
  flags: z.number().optional(),
});

const VIEW_AND_HISTORY = String((1n << 10n) | (1n << 16n));

/** A tool call the fake model is to make. */
export interface FakeCall {
  /** The tool. */
  name: string;
  /** Its arguments. */
  args?: Record<string, unknown>;
}

/** One request the fake model was given. */
export interface FakeRequest {
  /** The conversation. */
  messages: ChatMessage[];
  /** The tools on offer and how to think. */
  options: CompletionOptions | undefined;
}

/** A model that answers from its prompt, and what it was asked. */
export interface FakeModel {
  /** Every prompt the model was given, in order. */
  prompts: string[];
  /** The same, message by message, with what was offered. */
  requests: FakeRequest[];
  /**
   * `wanted` is a text to look for and cite; `answer`, when set, is said instead. While `turns` holds any and tools
   * are on offer, the model calls the tools of the next turn; after a result it repeats that result.
   */
  state: {
    wanted: string;
    answer: string;
    turns: FakeCall[][];
    /** The details the model finds in what it is given to read. */
    note: (material: Material) => Record<string, unknown>[];
  };
  /** What the model was given to read for details, in order; these are not among `prompts` and `requests`. */
  readings: Material[];
  /** Stands in for the AI gateway. */
  complete: Complete;
}

/** Who does something, and where. */
export interface Source {
  /** Who does it. */
  user: ApiUser;
  /** The server it happens in. */
  guildId: string;
  /** The channel it happens in. */
  channel: ApiChannel;
}

/** Who writes a test message, and where. */
export interface PostOptions {
  /** Alice when absent. */
  author?: ApiUser;
  /** The general channel when absent. */
  channelId?: string;
  /** The roles the author has for this message. */
  roles?: string[];
  /** Whether the message addresses the bot. */
  mention?: boolean;
}

/** A fake server with the bot on it. */
export interface TestWorld {
  /** The bot under test and the ways to act on it. */
  bot: MockBot;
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
  /** The fake model and what it was asked. */
  model: FakeModel;
  /** Delivers a chat message to the bot and gives back its id. */
  post: (content: string, options?: PostOptions) => Promise<string>;
  /** The messages the bot has sent. */
  sent: () => z.infer<typeof sentMessageSchema>[];
  /** Where this world's personality files are. */
  soulFiles: { path: string; examplePath: string };
  /** The bot's client, with its services. */
  client: UsingClient;
  /** The bot's own services, to look into what it stored. */
  services: Services;
  /** The folder of this world's profiles. */
  profilesPath: string;
}

/** What the fake model says without calling a tool. */
function said(content: string): ModelReply {
  return { content, toolCalls: [], message: { role: 'assistant', content } };
}

/** A turn in which the fake model calls tools. */
function calling(calls: readonly FakeCall[], turn: number): ModelReply {
  const toolCalls = calls.map(
    ({ name, args = {} }: FakeCall, i: number): ModelToolCall => ({
      id: `call-${turn}-${i}`,
      name,
      arguments: JSON.stringify(args),
    }),
  );
  return {
    content: '',
    toolCalls,
    message: {
      role: 'assistant',
      content: '',
      tool_calls: toolCalls.map(({ id: callId, name, arguments: input }: ModelToolCall) => ({
        id: callId,
        type: 'function',
        function: { name, arguments: input },
      })),
    },
  };
}

/** A fake model that cites the search result containing `wanted`, and calls the tools it is told to. */
function fakeModel(): FakeModel {
  const prompts: string[] = [];
  const requests: FakeRequest[] = [];
  const readings: Material[] = [];
  const state: FakeModel['state'] = { wanted: '', answer: '', turns: [], note: () => [] };
  const complete: Complete = async (messages: ChatMessage[], options?: CompletionOptions): Promise<ModelReply> => {
    if (messages[0]?.content === EXTRACTION_INSTRUCTIONS) {
      const material = materialSchema.parse(JSON.parse(messages.at(-1)?.content ?? ''));
      readings.push(material);
      return said(JSON.stringify({ details: state.note(material) }));
    }
    const prompt = messages.map((m: ChatMessage): string => m.content).join('\n');
    prompts.push(prompt);
    requests.push({ messages, options });
    const turn = options?.tools && options.toolChoice !== 'none' ? state.turns.shift() : undefined;
    if (turn) return calling(turn, requests.length);
    if (state.answer) return said(state.answer);
    const last = messages.at(-1);
    if (last?.role === 'tool') return said(`The tools say: ${last.content}`);
    const ref = new RegExp(`^\\[#(\\d+)\\] [^\\n]*${state.wanted}`, 'm').exec(prompt)?.[1];
    return said(ref ? `Here it is:\n[[${ref}]]` : 'I did not find it.');
  };
  return { prompts, requests, readings, state, complete };
}

/**
 * The whole bot on a fake Discord, with a fake model.
 *
 * @param options Malachite, the clock and another owner id than {@link OWNER}'s, or none, where a test needs them;
 *   who is allowed besides the owner ({@link ALICE} and {@link BOB} as members unless said), and where the data is.
 *   With `validateOptions: false` the fake Discord passes on options beyond their declared limits, to test what the
 *   bot does with them. `botPermissions` gives the bot a role with those, besides what everyone may do.
 * @returns The fake server, the bot and ways to act on them.
 */
export async function setup(
  options: {
    malachite?: Malachite;
    cli?: MlcCli;
    push?: GitPush;
    shell?: Shell;
    /** Another model than the fake, such as the gateway's own client on a fake network. */
    complete?: Complete;
    now?: () => number;
    ownerId?: string | undefined;
    validateOptions?: boolean;
    allowed?: readonly (readonly [ApiUser, GrantableLevel])[];
    databasePath?: string;
    profilesPath?: string;
    profilesOn?: boolean;
    relayMs?: number;
    botPermissions?: bigint;
    /** A Malachite agent that answers the owner in the model's place. */
    replyAgent?: ServiceOptions['replyAgent'];
  } = {},
): Promise<TestWorld> {
  const { validateOptions, allowed = MEMBERS, botPermissions, complete, ...serviceOptions } = options;
  const world = mockWorld();
  const botUser = world.botUser({ id: BOT, username: 'helper' });
  const guild = world.registerGuild();
  const general = world.registerChannel(guild.id, { name: 'general' });
  const staffRole = world.registerRole(guild.id, { name: 'staff' });
  const staff = world.registerChannel(guild.id, {
    name: 'staff',
    overwrites: [
      { id: guild.id, type: 'role', deny: VIEW_AND_HISTORY },
      { id: staffRole.id, type: 'role', allow: VIEW_AND_HISTORY },
    ],
  });
  // The mock seeds no permissions for @everyone by itself.
  world.registerRole(guild.id, { id: guild.id, name: '@everyone', permissions: VIEW_AND_HISTORY });
  world.registerMember(guild.id, { user: ALICE });
  world.registerMember(guild.id, { user: BOB, roles: [staffRole.id] });
  world.registerMember(guild.id, { user: OWNER });
  world.registerMember(guild.id, { user: STRANGER });
  const botRoles =
    botPermissions === undefined
      ? []
      : [world.registerRole(guild.id, { name: 'helper', permissions: String(botPermissions) }).id];
  world.registerBotMember(guild.id, { roles: botRoles });
  const privateThread = world.registerThread(general.id, { name: 'surprise', type: 12 });
  world.registerThreadMember(privateThread.id, BOB.id);
  // History from before the bot started, only reachable through the REST backfill.
  world.registerMessage(general.id, {
    id: id(1),
    author: BOB,
    content: 'The wifi password for the office is *correct-horse*',
  });

  const model = fakeModel();
  const client = createClient();
  // Never the project's own SOUL.md: each bot gets an empty directory and the shipped starter.
  const soulFiles = {
    path: join(mkdtempSync(join(tmpdir(), 'soul-')), DEFAULT_SOUL_PATH),
    examplePath: resolve(__dirname, '..', SOUL_EXAMPLE_FILE),
  };
  const profilesPath = serviceOptions.profilesPath ?? join(mkdtempSync(join(tmpdir(), 'profiles-')), 'profiles');
  const running = Object.assign(client, {
    services: await createServices(client, {
      databasePath: ':memory:',
      soul: soulFiles,
      skillsPath: resolve(__dirname, '..', SKILLS_FOLDER),
      model: {
        complete: complete ?? model.complete,
        toolReasoningEffort: DEFAULT_TOOL_REASONING_EFFORT,
      },
      ownerId: OWNER.id,
      ...serviceOptions,
      profilesPath,
    }),
  });
  // Without an owner there is nobody who could allow anyone.
  const ownerId = 'ownerId' in serviceOptions ? serviceOptions.ownerId : OWNER.id;
  if (ownerId !== undefined) {
    for (const [user, level] of allowed) await running.services.access.add(ownerId, user.id, level);
  }
  const bot = await createMockBot({
    validateOptions,
    client: running,
    world,
    botUser,
    commands: [
      AskCommand,
      SpawnCommand,
      SpawnedCommand,
      InitCommand,
      AgentsCommand,
      SoulCommand,
      MlcCommand,
      PushCommand,
      AccessCommand,
      ProfileCommand,
    ],
    components: [ApprovalAnswer, MalachiteConfirm, SoulEdit],
    events: [
      botReady,
      rawGuildCreate,
      guildCreate,
      messageCreate,
      messageUpdate,
      messageDelete,
      messageDeleteBulk,
      channelDelete,
      threadDelete,
    ],
    onCommandError: 'throw',
  });

  let count = 100;
  const post = async (
    content: string,
    { author = ALICE, channelId = general.id, roles = [], mention = false }: PostOptions = {},
  ): Promise<string> => {
    const messageId = id(++count);
    await bot.emit('MESSAGE_CREATE', {
      id: messageId,
      channel_id: channelId,
      guild_id: guild.id,
      author,
      member: { roles, joined_at: new Date(0).toISOString(), deaf: false, mute: false, flags: 0 },
      content: mention ? `<@${BOT}> ${content}` : content,
      mentions: mention ? [botUser] : [],
      mention_roles: [],
      mention_everyone: false,
      attachments: [],
      embeds: [],
      timestamp: new Date(Date.UTC(2026, 0, 2) + count * 60_000).toISOString(),
      edited_timestamp: null,
      tts: false,
      pinned: false,
      type: 0,
    });
    return messageId;
  };
  const sent = (): z.infer<typeof sentMessageSchema>[] =>
    bot.restCalls(Routes.createMessage).map((call: { body?: unknown }) => sentMessageSchema.parse(call.body));

  const { services } = running;
  return {
    bot,
    client: running,
    guild,
    general,
    staff,
    staffRole,
    privateThread,
    model,
    post,
    sent,
    soulFiles,
    services,
    profilesPath,
  };
}
