import { ChannelType, PermissionFlagsBits, type UsingClient } from 'seyfert';
import type { AccessAudience, AccessList } from '../access';
import {
  isMissing,
  keepAllPrivate,
  keepPrivate,
  type NamedPermission,
  openToOthers,
  privateOverwrites,
  requirePermissions,
  type SeenChannel,
  seenChannel,
  type ServerClient,
  type ServerView,
  viewServer,
} from '../discord/privateChannels';
import { NO_MENTIONS } from '../discord/reply';
import { splitMessage } from '../discord/split';
import type { MalachiteGate } from '../malachite/gate';
import type { RoomMessage } from '../malachite/replies';
import type { AgentChannel } from '../models/agentChannel';
import { Refusal } from '../refusal';
import { type SerialQueue, serialQueue } from '../serialQueue';
import type { AgentChannelStore } from '../storage/agentChannelStore';
import { type AgentReply, unposted, webhookName } from './replies';

/** The category the channels are in. */
export const AGENT_CATEGORY = 'spawned';
/** The most channels Discord takes in a category. */
const CATEGORY_CHANNELS = 50;

/** What the bot needs in a server for `/spawned`, and what Discord calls it. */
const NEEDED: readonly NamedPermission[] = [
  [PermissionFlagsBits.ManageChannels, 'Manage Channels'],
  [PermissionFlagsBits.ManageWebhooks, 'Manage Webhooks'],
  [PermissionFlagsBits.ViewChannel, 'View Channels'],
  [PermissionFlagsBits.SendMessages, 'Send Messages'],
  [PermissionFlagsBits.ReadMessageHistory, 'Read Message History'],
];

/** What the bot does in an agent's channel besides talking. */
const BOT_ALSO: bigint = PermissionFlagsBits.ManageChannels | PermissionFlagsBits.ManageWebhooks;

/** The part of the bot that agent channels work through. */
export type AgentChannelClient = ServerClient & Pick<UsingClient, 'applicationId' | 'logger' | 'webhooks'>;

/** What agent channels are made of. */
export interface AgentChannelsOptions {
  /** Discord. */
  client: AgentChannelClient;
  /** Which channel is for which agent. */
  store: AgentChannelStore;
  /** Malachite. */
  gate: MalachiteGate;
  /** Who may see the channels. */
  access: AccessList;
  /** How long to rest between two looks for new replies. */
  relayMs: number;
}

/** What `/spawned` did. */
export interface SyncReport {
  /** The channels of the agents that are there, newest agent first. */
  channels: { agent: string; channelId: string; created: boolean }[];
  /** Agents the bot started that Malachite no longer has. */
  gone: string[];
  /** Agents that got no channel, and why. */
  leftOut: { agent: string; reason: string }[];
  /** Channels whose permissions are not as they should be and could not be changed. */
  outdated: string[];
}

interface Hook {
  id: string;
  token: string;
}

/**
 * One Discord channel per Malachite agent the bot started: the agent's replies are posted there through a webhook
 * under its name, and what someone writes there who may give agents work goes to the agent. A webhook cannot read, so it is the
 * bot that reads the channel. Nothing here ever deletes a channel or a webhook.
 */
export class AgentChannels {
  /** Making, securing and relaying take their turn, so that nothing is made or posted twice. */
  private readonly inTurn: SerialQueue = serialQueue();
  /** Messages of one channel reach its agent in the order they were written. */
  private readonly forwarding = new Map<string, SerialQueue>();
  private readonly webhooks = new Map<string, Hook>();
  /** The last thing logged per channel, so that a lasting problem is logged once and not at every look. */
  private readonly problems = new Map<string, string>();
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  private stopped = false;

  /**
   * @param options Discord, the store, Malachite, the access list and the time between looks.
   */
  constructor(
    /** Discord, the store, Malachite, the access list and the time between looks. */
    private readonly options: AgentChannelsOptions,
  ) {}

  /**
   * Says whether a channel is an agent's.
   *
   * @param channelId The Discord channel.
   * @returns The agent's name, or undefined.
   */
  async agentOf(channelId: string): Promise<string | undefined> {
    return (await this.options.store.find(channelId))?.agentName;
  }

  /**
   * Makes a channel with a webhook for every agent the bot started that Malachite still has, in the category
   * {@link AGENT_CATEGORY}. What exists is kept and put right, so running it again makes nothing twice.
   *
   * @param userId Who asks; the owner.
   * @param guildId The server.
   * @returns What it did.
   */
  async sync(userId: string, guildId: string): Promise<SyncReport> {
    const team = await this.options.gate.team(userId);
    return this.inTurn(async (): Promise<SyncReport> => {
      const report: SyncReport = { channels: [], gone: team.gone, leftOut: [], outdated: [] };
      if (!team.agents.length) return report;
      const server = await viewServer(this.options.client, guildId, this.audience(guildId));
      requirePermissions(server.held, NEEDED);

      const stored = (await this.options.store.all()).filter((row: AgentChannel): boolean => row.guildId === guildId);
      const category = await this.category(server, stored);
      for (const agent of team.agents) {
        const row = stored.find((candidate: AgentChannel): boolean => candidate.agentName === agent);
        const kept = server.channels.find(
          (channel: SeenChannel): boolean => channel.id === row?.channelId && channel.type === ChannelType.GuildText,
        );
        if (row && !kept) await this.forget(row.channelId);
        const channel = kept ?? this.namesake(server, category, agent) ?? (await this.create(server, category, agent));
        if (typeof channel === 'string') {
          report.leftOut.push({ agent, reason: channel });
          continue;
        }
        if (!(await keepPrivate(this.options.client, server, channel, BOT_ALSO))) {
          // A channel the bot finds is only taken for an agent's if nobody else reads what is posted there.
          if (!kept && openToOthers(channel.overwrites, server.audience)) {
            report.leftOut.push({ agent, reason: `<#${channel.id}> has its name but others can see it` });
            continue;
          }
          report.outdated.push(channel.id);
        }
        if (!kept) {
          await this.options.store.save({ channelId: channel.id, guildId, agentName: agent, lastMessageId: null });
        }
        // Asked of Discord again: somebody may have deleted the one the bot remembers.
        this.webhooks.delete(channel.id);
        await this.webhook(channel.id, agent);
        const created = !server.channels.some((known: SeenChannel): boolean => known.id === channel.id);
        report.channels.push({ agent, channelId: channel.id, created });
        if (created) server.channels.push(channel);
      }
      return report;
    });
  }

  /**
   * Puts the permissions of every agent channel right, for what changed on the list, also while the bot was down.
   * Changing them takes Manage Roles, which a host may have kept from the bot.
   *
   * @returns The channels that are not as they should be and stay so.
   */
  async secure(): Promise<string[]> {
    return this.inTurn(async (): Promise<string[]> => {
      const { client, store } = this.options;
      const allowedIn = (guildId: string): AccessAudience => this.audience(guildId);
      return keepAllPrivate(client, await store.all(), allowedIn, BOT_ALSO);
    });
  }

  /**
   * Posts what agents have said since the last look. A channel that somebody can see whom it is not for gets nothing
   * until that is put right.
   *
   * @returns Once everything new is posted. A channel that fails is logged and tried again at the next look.
   */
  async relay(): Promise<void> {
    await this.inTurn(async (): Promise<void> => {
      const rows = await this.options.store.all();
      if (!rows.length) return;
      const conversations = await this.options.gate.conversations([
        ...new Set(rows.map((row: AgentChannel): string => row.agentName)),
      ]);
      for (const row of rows) {
        if (this.stopped) return;
        const messages = conversations.get(row.agentName);
        if (!messages) continue;
        try {
          await this.post(row, messages);
        } catch (error) {
          this.problem(row.channelId, `Could not post the replies of ${row.agentName}:`, error);
        }
      }
    });
  }

  /**
   * Sends an agent what somebody wrote in its channel.
   *
   * @param userId Who wrote it; someone who may give agents work.
   * @param channelId The agent's channel.
   * @param agent The agent.
   * @param text What they wrote.
   * @returns Once Malachite has it: true, or false when the channel is open to others, so that no reply is posted.
   */
  async forward(userId: string, channelId: string, agent: string, text: string): Promise<boolean> {
    let queue = this.forwarding.get(channelId);
    if (!queue) this.forwarding.set(channelId, (queue = serialQueue()));
    return queue(async (): Promise<boolean> => {
      // Looked at first: once the agent has the message, nothing may still report it as failed.
      const row = await this.options.store.find(channelId);
      const exposed = row !== undefined && (await this.isExposed(row));
      await this.options.gate.tell(userId, agent, text);
      return !exposed;
    });
  }

  /**
   * Stops treating a channel as an agent's, because it is gone.
   *
   * @param channelId The channel.
   * @returns Once it is forgotten.
   */
  async forget(channelId: string): Promise<void> {
    this.webhooks.delete(channelId);
    this.forwarding.delete(channelId);
    this.problems.delete(channelId);
    await this.options.store.remove(channelId);
  }

  /** Puts permissions right, then looks for new replies again and again until {@link AgentChannels.stop}. */
  start(): void {
    if (this.running || this.stopped) return;
    this.running = true;
    this.secure().then(
      (outdated: string[]): void => {
        if (outdated.length) {
          this.options.client.logger.warn(
            `The permissions of the agent channels ${outdated.join(', ')} are out of date, and the bot needs Manage Roles to change them.`,
          );
        }
      },
      (error: unknown): void => this.problem('secure', 'Could not check who sees the agent channels:', error),
    );
    const next = (): void => {
      if (this.stopped) return;
      this.timer = setTimeout((): void => {
        this.relay()
          .then(
            (): boolean => this.problems.delete('relay'),
            (error: unknown): void => this.problem('relay', 'Could not look for replies of agents:', error),
          )
          .finally(next);
      }, this.options.relayMs);
    };
    next();
  }

  /**
   * Ends the looking.
   *
   * @returns Once what was under way is done.
   */
  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.inTurn(async (): Promise<void> => undefined);
  }

  /** Posts what is new in one channel. */
  private async post(row: AgentChannel, messages: readonly RoomMessage[]): Promise<void> {
    const replies = unposted(messages, row.agentName, row.lastMessageId);
    if (!replies.length) {
      // The room has been looked at: whatever is said from now on is new.
      if (row.lastMessageId === null) await this.options.store.advance(row.channelId, '');
      return;
    }
    try {
      if (await this.isExposed(row)) {
        this.problem(
          row.channelId,
          `Holding the replies of ${row.agentName}:`,
          new Refusal(`People who may not see what agents do can see channel ${row.channelId}.`),
        );
        return;
      }
    } catch (error) {
      if (isMissing(error)) return this.forget(row.channelId);
      throw error;
    }
    for (const reply of replies) await this.write(row, reply);
    this.problems.delete(row.channelId);
  }

  /** Posts one reply under the agent's name and notes that it is posted. */
  private async write({ channelId, agentName }: AgentChannel, reply: AgentReply): Promise<void> {
    const { id, token } = await this.webhook(channelId, agentName);
    try {
      for (const content of splitMessage(reply.text)) {
        await this.options.client.webhooks.writeMessage(id, token, {
          body: { content, username: webhookName(agentName), allowed_mentions: NO_MENTIONS },
        });
      }
    } catch (error) {
      // Somebody deleted the webhook: the next look finds or makes another.
      if (isMissing(error)) this.webhooks.delete(channelId);
      throw error;
    }
    await this.options.store.advance(channelId, reply.id);
  }

  /** The bot's webhook in a channel, made if there is none. */
  private async webhook(channelId: string, agent: string): Promise<Hook> {
    const known = this.webhooks.get(channelId);
    if (known) return known;
    const { webhooks, applicationId } = this.options.client;
    const listed = await webhooks.listFromChannel(channelId);
    const own = listed.find((hook): boolean => hook.applicationId === applicationId && hook.token !== undefined);
    const { id, token } = own ?? (await webhooks.create(channelId, { name: webhookName(agent) }));
    if (!token) throw new Refusal('Discord gave no token for the webhook, so the bot cannot post through it.');
    const hook = { id, token };
    this.webhooks.set(channelId, hook);
    return hook;
  }

  /** The category for agent channels: the one they are in, else one of the name, else a new one. */
  private async category(server: ServerView, stored: readonly AgentChannel[]): Promise<string> {
    const mine = new Set(stored.map((row: AgentChannel): string => row.channelId));
    const categories = server.channels.filter(
      (channel: SeenChannel): boolean => channel.type === ChannelType.GuildCategory,
    );
    const used = new Set(
      server.channels.flatMap((channel: SeenChannel): string[] =>
        mine.has(channel.id) && channel.parentId ? [channel.parentId] : [],
      ),
    );
    const found =
      categories.find((category: SeenChannel): boolean => used.has(category.id)) ??
      categories.find((category: SeenChannel): boolean => category.name.toLowerCase() === AGENT_CATEGORY);
    if (found) return found.id;
    const created = await this.options.client.guilds.channels.create(server.audience.guildId, {
      name: AGENT_CATEGORY,
      type: ChannelType.GuildCategory,
      permission_overwrites: privateOverwrites(server.audience, BOT_ALSO),
    });
    return created.id;
  }

  /** A channel of the agent's name already in the category, as there is after the database was lost. */
  private namesake(server: ServerView, category: string, agent: string): SeenChannel | undefined {
    return server.channels.find(
      (channel: SeenChannel): boolean =>
        channel.parentId === category && channel.type === ChannelType.GuildText && channel.name === agent,
    );
  }

  /** A new channel for an agent, or why there can be none. */
  private async create(server: ServerView, category: string, agent: string): Promise<SeenChannel | string> {
    const held = server.channels.filter((channel: SeenChannel): boolean => channel.parentId === category).length;
    if (held >= CATEGORY_CHANNELS) return `the category holds ${CATEGORY_CHANNELS} channels already`;
    const overwrites = privateOverwrites(server.audience, BOT_ALSO);
    const { id } = await this.options.client.guilds.channels.create(server.audience.guildId, {
      name: agent,
      type: ChannelType.GuildText,
      parent_id: category,
      topic: `Malachite agent @${agent}`,
      permission_overwrites: overwrites,
    });
    return { id, type: ChannelType.GuildText, name: agent, parentId: category, overwrites };
  }

  /** Whom the channels are for: those who may see what agents do. */
  private audience(guildId: string): AccessAudience {
    return this.options.access.audience(guildId, 'status');
  }

  /** Says whether somebody else than those it is for can see an agent's channel, as Discord has it now. */
  private async isExposed({ guildId, channelId }: AgentChannel): Promise<boolean> {
    const { client } = this.options;
    const { overwrites } = seenChannel(await client.proxy.channels(channelId).get());
    return openToOthers(overwrites, { guildId, botId: client.botId, ...this.audience(guildId) });
  }

  /** Logs a problem, unless it is the one logged last for the same thing. */
  private problem(about: string, message: string, error: unknown): void {
    const said = `${message} ${error instanceof Error ? error.message : String(error)}`;
    if (this.problems.get(about) === said) return;
    this.problems.set(about, said);
    this.options.client.logger.error(message, error);
  }
}
