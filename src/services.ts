import { type Client, type ParseClient, SeyfertError, type UsingClient } from 'seyfert';
import { AccessList, AuditLog, UsageLog } from './access';
import { type AgentChannelClient, AgentChannels } from './agentChannels';
import type { ChatDependencies, GatewayModel } from './chat';
import {
  CONFIRM_MS,
  DEFAULT_STATUS_TEXT,
  DISCORD_WAIT_MS,
  LIMITS,
  PROFILE_MAX_WAIT_MS,
  PROFILE_RETRY_MS,
  RELAY_MS,
  SOUL_MAX_CHARS,
} from './config';
import { openDatabase } from './database';
import { ThreadMembers } from './discord/channels';
import { CommandRegistrar, type RegistrarClient } from './discord/commandRegistrar';
import { type FetchPage, HistorySync } from './discord/history';
import { type ReadableMessage, toStoredMessage } from './discord/record';
import { FileReader, VoiceReader } from './files';
import { type ExpiryFollower, followExpiry } from './followExpiry';
import { Knowledge } from './knowledge';
import type { Complete } from './llm/gateway';
import type { Transcribe } from './llm/transcribe';
import { type LucyClient, LucyRoom } from './lucy';
import type { MlcCli } from './malachite/cli';
import type { Malachite } from './malachite/client';
import { MalachiteGate } from './malachite/gate';
import type { GitPush } from './malachite/push';
import { ReplyAgent, type ReplyAgentOptions } from './malachite/replyAgent';
import type { Shell } from './malachite/shell';
import { clearProfileCursors } from './models/profileCursor';
import { PeopleSettings } from './people';
import { ProfileLearner } from './profiles/learner';
import { ProfileStore } from './profiles/profileStore';
import { createReminderTools, type ReminderClient, Reminders } from './reminders';
import { RunningAnswers } from './running';
import { MessageSearch } from './search/messageSearch';
import { loadSkills } from './skills';
import { Soul, type SoulOptions } from './soul';
import type { UnreadableCharacter } from './souls';
import { type ModelFacts, StatusCheck } from './status';
import { AgentChannelStore } from './storage/agentChannelStore';
import { CommandRegistrationStore } from './storage/commandRegistrationStore';
import { LucyChannelStore } from './storage/lucyChannelStore';
import { MessageStore, type StoredMessage } from './storage/messageStore';
import { SpawnLog } from './storage/spawnLog';
import { Timings } from './timings';
import { createMessageTools } from './tools/messages';
import { createWebTools } from './tools/web';

/** What events, commands and buttons work with, attached to the client. */
export interface Services extends ChatDependencies {
  /** Notes details about people from what they write; absent while profiles are off. */
  learner?: ProfileLearner;
  /** The Discord channels of Malachite agents. */
  agentChannels: AgentChannels;
  /** The channel where the bot answers without a mention. */
  lucy: LucyRoom;
  /** Keeps the slash commands registered in each server. */
  registrar: CommandRegistrar;
  /** The record of what was allowed and what was done on the owner's computer from Discord. */
  audit: AuditLog;
  /** What people want to be reminded of. */
  reminders: Reminders;
  /** The answers that are being written, so that they can be stopped. */
  running: RunningAnswers;
  /** Puts right what follows when someone's access runs out. */
  expiry: ExpiryFollower;
  /** Finds out how the bot stands, for the owner. */
  status: StatusCheck;
  /** The line under the bot's name in Discord. */
  statusText: string;
}

declare module 'seyfert' {
  interface SeyfertRegistry {
    client: ParseClient<Client<true>> & { services: Services };
  }
}

/** Where the services keep their data and what they talk to. */
export interface ServiceOptions {
  /** The SQLite file, or `:memory:`. */
  databasePath: string;
  /** The folder of the profiles. */
  profilesPath: string;
  /** Whether details about people are noted and used; they are when absent. */
  profilesOn?: boolean;
  /** The owner's personality file, the starter one and the folder of the ready-made ones. */
  soul: Pick<SoulOptions, 'path' | 'examplePath' | 'presetsPath'>;
  /** The folder of the guides to the model's tools. */
  skillsPath: string;
  /** The Discord user with the owner level; undefined: nobody has it. */
  ownerId: string | undefined;
  /** The bot's time zone, such as `Europe/Berlin`: daily limits start over at its midnight. */
  timeZone: string;
  /** The bot's own keys. They are blanked out of the record of what was done. */
  secrets?: readonly string[];
  /** The model at the gateway. */
  model: GatewayModel;
  /** What the host set about the models, for `/status`, which leaves it out when absent. */
  models?: ModelFacts;
  /**
   * The Malachite agent that answers the owner in the model's place. With it, only the owner starts and messages
   * agents; everyone else who is allowed is answered by the model.
   */
  replyAgent?: Omit<ReplyAgentOptions, 'access' | 'audit'>;
  /** The MCP connection to Malachite; absent when no agent id is set. */
  malachite?: Malachite;
  /** Malachite's command line. */
  cli?: MlcCli;
  /** What pushes a project to its remote. */
  push?: GitPush;
  /** The shell the owner may have commands run in. */
  shell?: Shell;
  /** How long to rest between two looks for what agents have said; {@link RELAY_MS} when absent. */
  relayMs?: number;
  /** Whether the bot may look things up on the web; it may not when absent. */
  webSearch?: boolean;
  /** Turns voice messages into text; they are not listened to when absent. */
  transcribe?: Transcribe;
  /** The line under the bot's name in Discord; {@link DEFAULT_STATUS_TEXT} when absent. */
  statusText?: string;
  /** Fetches the files people send; from the network when absent. */
  fetch?: typeof fetch;
  /** The clock, in milliseconds; the system's when absent. */
  now?: () => number;
}

/** Whether an author is a bot, or no user at all: a webhook's messages carry an id that Discord has no user for. */
async function isNoPerson(client: Pick<UsingClient, 'users'>, userId: string): Promise<boolean> {
  try {
    return (await client.users.fetch(userId)).bot ?? false;
  } catch (error) {
    if (error instanceof SeyfertError && error.metadata?.status === 404) return true;
    throw error;
  }
}

/**
 * Opens the database and builds everything the bot works with. Nothing of it does anything by itself before
 * `startServices`, and `stopServices` ends it.
 *
 * @param client The parts of the bot that messages are read and sent and the bot's channels are kept through.
 * @param options Where the data is, the model, Malachite and what the host switched on.
 * @returns The services.
 */
export async function createServices(
  client: Pick<UsingClient, 'messages' | 'threads' | 'users'> &
    AgentChannelClient &
    LucyClient &
    RegistrarClient &
    ReminderClient,
  options: ServiceOptions,
): Promise<Services> {
  const database = await openDatabase(options.databasePath);
  const store = new MessageStore(database);
  const { model, now = Date.now, timeZone, secrets, transcribe, webSearch = false } = options;
  const { fetch: fetchFile = fetch, statusText = DEFAULT_STATUS_TEXT } = options;
  const onError = (message: string, error: unknown): void => client.logger.error(message, error);
  const audit = new AuditLog(database, { secrets, now, onError });
  await audit.forgetOld();
  const access = await AccessList.open(database, options.ownerId, {
    audit,
    now,
    // While a Malachite agent answers the owner, nothing anybody else asks for may reach it or run on its account.
    ownersAlone: options.replyAgent ? ['agents'] : [],
  });
  const usage = new UsageLog(database, { access, timeZone, now, onError });
  const replyAgent = options.replyAgent && new ReplyAgent({ ...options.replyAgent, access, audit });
  const soul = new Soul({
    ...options.soul,
    access,
    maxChars: SOUL_MAX_CHARS,
    onUnreadable: ({ file, reason }: UnreadableCharacter): void =>
      client.logger.warn(`Left the character ${file} out: ${reason}`),
  });
  const skills = await loadSkills(options.skillsPath);
  const profiles = new ProfileStore({
    directory: options.profilesPath,
    database,
    maxDetails: LIMITS.profileDetails,
    now,
  });
  const gate = new MalachiteGate({
    malachite: options.malachite,
    cli: options.cli,
    push: options.push,
    shell: options.shell,
    log: new SpawnLog(database),
    access,
    audit,
    confirmMs: CONFIRM_MS,
    now,
  });
  const fetchPage: FetchPage = async (channelId: string, guildId: string, query: Parameters<FetchPage>[2]) => {
    const fetched = await client.messages.list(channelId, query);
    return {
      ids: fetched.map((message: ReadableMessage): string => message.id),
      messages: fetched.flatMap(
        (message: ReadableMessage): StoredMessage | StoredMessage[] =>
          toStoredMessage(message, guildId, client.botId) ?? [],
      ),
    };
  };
  const history = new HistorySync(store, fetchPage, {
    waitMs: DISCORD_WAIT_MS,
    onBackgroundError: (channelId: string, error: unknown): void =>
      client.logger.error(`Stopped reading older history of channel ${channelId}:`, error),
  });
  const { profilesOn = true } = options;
  // Forgotten while off, so that what is written meanwhile is not gone through once profiles are on again.
  if (!profilesOn) await database.run(clearProfileCursors);
  // Notes are written by the model at the gateway, whoever answers the owner.
  const learner = profilesOn
    ? new ProfileLearner({
        store,
        profiles,
        database,
        complete: model.complete,
        isBot: (userId: string): Promise<boolean> => isNoPerson(client, userId),
        batch: LIMITS.profileBatch,
        window: LIMITS.profileWindow,
        maxWaitMs: PROFILE_MAX_WAIT_MS,
        retryMs: PROFILE_RETRY_MS,
        onError: (channelId: string, error: unknown): void =>
          client.logger.error(`Could not read channel ${channelId} for profile details:`, error),
        now,
      })
    : undefined;
  const search = new MessageSearch(database);
  const agentChannelStore = new AgentChannelStore(database);
  const agentChannels = new AgentChannels({
    client,
    store: agentChannelStore,
    gate,
    access,
    relayMs: options.relayMs ?? RELAY_MS,
  });
  const lucyChannelStore = new LucyChannelStore(database);
  const lucy = new LucyRoom({ client, store: lucyChannelStore, access });
  const expiry = followExpiry({ access, gate, rooms: [lucy, agentChannels], logger: client.logger });
  const registrar = new CommandRegistrar({ client, store: new CommandRegistrationStore(database) });
  const people = new PeopleSettings({ database, timeZone });
  const reminders = new Reminders({ database, access, people, client, now, onError });
  const completeFor = (userId: string): Complete => usage.meter(userId, model.complete);
  const timings = new Timings();
  const status = new StatusCheck({
    client,
    database,
    access,
    usage,
    timings,
    lucyChannels: lucyChannelStore,
    agentChannels: agentChannelStore,
    malachite: options.malachite,
    cli: options.cli,
    switches: {
      webSearch,
      voice: transcribe !== undefined,
      profiles: profilesOn,
      agentReplies: replyAgent !== undefined,
    },
    models: options.models,
    now,
    onError,
  });
  return {
    store,
    search,
    history,
    threadMembers: new ThreadMembers(client, now),
    model,
    replyAgent,
    soul,
    skills,
    gate,
    access,
    audit,
    usage,
    profiles,
    profilesOn,
    learner,
    agentChannels,
    lucy,
    registrar,
    people,
    timeZone,
    reminders,
    knowledge: new Knowledge({ database, access, now }),
    files: new FileReader({ fetch: fetchFile, onError }),
    voice: transcribe && new VoiceReader({ transcribe, fetch: fetchFile }),
    ownTools: {
      messages: createMessageTools({ store, search, now }),
      web: webSearch ? createWebTools({ completeFor, onError }) : [],
      reminders: createReminderTools({ reminders, people }),
    },
    timings,
    running: new RunningAnswers(access),
    expiry,
    status,
    statusText,
    now,
  };
}
