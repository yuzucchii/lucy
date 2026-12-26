import { type Client, type ParseClient, SeyfertError, type UsingClient } from 'seyfert';
import { AccessList } from './access';
import { type AgentChannelClient, AgentChannels } from './agentChannels';
import { type ChatDependencies } from './chat';
import {
  CONFIRM_MS,
  LIMITS,
  PROFILE_MAX_WAIT_MS,
  PROFILE_RETRY_MS,
  RELAY_MS,
  SOUL_MAX_CHARS,
} from './config';
import { openDatabase } from './database';
import { CommandRegistrar, type RegistrarClient } from './discord/commandRegistrar';
import { type FetchPage, HistorySync } from './discord/history';
import { type ReadableMessage, toStoredMessage } from './discord/record';
import type { Complete, ReasoningEffort } from './llm/gateway';
import { type LucyClient, LucyRoom } from './lucy';
import type { MlcCli } from './malachite/cli';
import type { Malachite } from './malachite/client';
import { MalachiteGate } from './malachite/gate';
import type { GitPush } from './malachite/push';
import { clearProfileCursors } from './models/profileCursor';
import { ProfileLearner } from './profiles/learner';
import { ProfileStore } from './profiles/profileStore';
import { MessageSearch } from './search/messageSearch';
import { Soul } from './soul';
import { AgentChannelStore } from './storage/agentChannelStore';
import { CommandRegistrationStore } from './storage/commandRegistrationStore';
import { LucyChannelStore } from './storage/lucyChannelStore';
import { MessageStore, type StoredMessage } from './storage/messageStore';
import { SpawnLog } from './storage/spawnLog';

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
  /** The owner's personality file and the starter one. */
  soul: { path: string; examplePath: string };
  /** The Discord user with the owner level; undefined: nobody has it. */
  ownerId: string | undefined;
  /** How long the model may think after a tool call. */
  toolReasoningEffort: ReasoningEffort;
  /** Asks the model. */
  complete: Complete;
  /** The MCP connection to Malachite; absent when no agent id is set. */
  malachite?: Malachite;
  /** Malachite's command line. */
  cli?: MlcCli;
  /** What pushes a project to its remote. */
  push?: GitPush;
  /** How long to rest between two looks for what agents have said; {@link RELAY_MS} when absent. */
  relayMs?: number;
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
 * Opens the database and builds everything the bot works with.
 *
 * @param client The parts of the bot the history is read and the bot's channels are kept through.
 * @param options Where the data is, the model and Malachite.
 * @returns The services. `store.close()` closes the database.
 */
export async function createServices(
  client: Pick<UsingClient, 'messages' | 'users'> & AgentChannelClient & LucyClient & RegistrarClient,
  options: ServiceOptions,
): Promise<Services> {
  const database = await openDatabase(options.databasePath);
  const store = new MessageStore(database);
  const access = await AccessList.open(database, options.ownerId);
  const soul = new Soul({ ...options.soul, access, maxChars: SOUL_MAX_CHARS });
  const profiles = new ProfileStore({
    directory: options.profilesPath,
    database,
    maxDetails: LIMITS.profileDetails,
    now: options.now,
  });
  const gate = new MalachiteGate({
    malachite: options.malachite,
    cli: options.cli,
    push: options.push,
    log: new SpawnLog(database),
    access,
    confirmMs: CONFIRM_MS,
    now: options.now,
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
    foregroundPages: LIMITS.foregroundHistoryPages,
    onBackgroundError: (channelId: string, error: unknown): void =>
      client.logger.error(`Stopped reading older history of channel ${channelId}:`, error),
  });
  const { complete, toolReasoningEffort, profilesOn = true } = options;
  // Forgotten while off, so that what is written meanwhile is not gone through once profiles are on again.
  if (!profilesOn) await database.run(clearProfileCursors);
  const learner = profilesOn
    ? new ProfileLearner({
        store,
        profiles,
        database,
        complete,
        isBot: (userId: string): Promise<boolean> => isNoPerson(client, userId),
        batch: LIMITS.profileBatch,
        window: LIMITS.profileWindow,
        maxWaitMs: PROFILE_MAX_WAIT_MS,
        retryMs: PROFILE_RETRY_MS,
        onError: (channelId: string, error: unknown): void =>
          client.logger.error(`Could not read channel ${channelId} for profile details:`, error),
        now: options.now,
      })
    : undefined;
  const search = new MessageSearch(database);
  const agentChannels = new AgentChannels({
    client,
    store: new AgentChannelStore(database),
    gate,
    access,
    relayMs: options.relayMs ?? RELAY_MS,
  });
  const lucy = new LucyRoom({ client, store: new LucyChannelStore(database), access });
  const registrar = new CommandRegistrar({ client, store: new CommandRegistrationStore(database) });
  return {
    store,
    search,
    history,
    complete,
    toolReasoningEffort,
    soul,
    gate,
    access,
    profiles,
    profilesOn,
    learner,
    agentChannels,
    lucy,
    registrar,
  };
}
