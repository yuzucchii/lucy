import { ChannelType, PermissionFlagsBits, type UsingClient } from 'seyfert';
import type { AccessList } from '../access';
import {
  keepAllPrivate,
  keepPrivate,
  type NamedPermission,
  privateOverwrites,
  requirePermissions,
  type SeenChannel,
  type ServerClient,
  viewServer,
} from '../discord/privateChannels';
import type { LucyChannel } from '../models/lucyChannel';
import { type SerialQueue, serialQueue } from '../serialQueue';
import type { LucyChannelStore } from '../storage/lucyChannelStore';

/** The name `/init` gives the channel. The channel is known by its id from then on. */
export const LUCY_CHANNEL = 'lucy';

/** What the bot needs in a server for `/init`, and what Discord calls it. */
const NEEDED: readonly NamedPermission[] = [
  [PermissionFlagsBits.ManageChannels, 'Manage Channels'],
  [PermissionFlagsBits.ViewChannel, 'View Channels'],
  [PermissionFlagsBits.SendMessages, 'Send Messages'],
  [PermissionFlagsBits.ReadMessageHistory, 'Read Message History'],
];

/** What the bot does in the channel besides talking. */
const BOT_ALSO: bigint = PermissionFlagsBits.ManageChannels;

/** The part of the bot the channel is made through. */
export type LucyClient = ServerClient & Pick<UsingClient, 'logger'>;

/** What the channel is made of. */
export interface LucyRoomOptions {
  /** Discord. */
  client: LucyClient;
  /** Which channel was made in which server. */
  store: LucyChannelStore;
  /** Who may see the channel. */
  access: AccessList;
}

/** What `/init` did. */
export interface InitReport {
  /** The channel. */
  channelId: string;
  /** Whether it was made just now. */
  created: boolean;
  /** Whether who can see it is not as it should be and could not be changed. */
  outdated: boolean;
}

/**
 * The channel `lucy` of a server: private to everyone who may use the bot, and the one place where it answers without
 * being mentioned. It is known by its id alone, so renaming it changes nothing and a channel somebody else calls
 * `lucy` is like any other. Nothing here ever deletes a channel.
 */
export class LucyRoom {
  /** Making and securing take their turn, so that nothing is made twice. */
  private readonly inTurn: SerialQueue = serialQueue();
  /** The queues that answers come from one at a time. */
  private readonly answering = new Map<string, SerialQueue>();

  /**
   * @param options Discord, the store and the access list.
   */
  constructor(
    /** Discord, the store and the access list. */
    private readonly options: LucyRoomOptions,
  ) {}

  /**
   * Says whether a channel is one the bot answers in without a mention.
   *
   * @param channelId The Discord channel.
   * @returns Whether it is.
   */
  async isLucy(channelId: string): Promise<boolean> {
    return (await this.options.store.find(channelId)) !== undefined;
  }

  /**
   * Runs what answers a message of the channel once what waits in the same turn before it is answered.
   *
   * @param turn Names what waits for each other: the channel, or a part of it that is answered apart.
   * @param answer What answers.
   * @returns Once it has run.
   */
  async oneAtATime(turn: string, answer: () => Promise<void>): Promise<void> {
    let queue = this.answering.get(turn);
    if (!queue) this.answering.set(turn, (queue = serialQueue()));
    await queue(answer);
  }

  /**
   * Makes the server's channel, or keeps the one made before and puts right who can see it.
   *
   * @param userId Who asks; the owner.
   * @param guildId The server.
   * @returns What it did.
   */
  async init(userId: string, guildId: string): Promise<InitReport> {
    const { client, store, access } = this.options;
    access.require(userId, 'owner');
    return this.inTurn(async (): Promise<InitReport> => {
      const server = await viewServer(client, guildId, access.holders('member'));
      requirePermissions(server.held, NEEDED);
      const stored = await store.ofGuild(guildId);
      const kept = server.channels.find(
        (channel: SeenChannel): boolean => channel.id === stored?.channelId && channel.type === ChannelType.GuildText,
      );
      if (kept) {
        const current = await keepPrivate(client, server, kept, BOT_ALSO);
        return { channelId: kept.id, created: false, outdated: !current };
      }
      const { id } = await client.guilds.channels.create(guildId, {
        name: LUCY_CHANNEL,
        type: ChannelType.GuildText,
        topic: 'Write here and the bot answers, no mention needed.',
        permission_overwrites: privateOverwrites(server.audience, BOT_ALSO),
      });
      await store.save({ guildId, channelId: id });
      return { channelId: id, created: true, outdated: false };
    });
  }

  /**
   * Puts the permissions of every server's channel right, after the list of people changed or while the bot was down.
   * Changing them takes Manage Roles, which the bot is not asked to have.
   *
   * @returns The channels that are not as they should be and stay so.
   */
  async secure(): Promise<string[]> {
    return this.inTurn(async (): Promise<string[]> => {
      const { client, store, access } = this.options;
      const channels: LucyChannel[] = await store.all();
      return keepAllPrivate(client, channels, access.holders('member'), BOT_ALSO);
    });
  }

  /**
   * Stops treating a channel as a server's, because it is gone.
   *
   * @param channelId The channel.
   * @returns Once it is forgotten.
   */
  async forget(channelId: string): Promise<void> {
    this.answering.delete(channelId);
    await this.options.store.remove(channelId);
  }

  /** Puts right who sees the channels, for what changed while the bot was down. Failures are logged. */
  start(): void {
    const { logger } = this.options.client;
    this.secure().then(
      (outdated: string[]): void => {
        if (outdated.length) {
          logger.warn(
            `The permissions of the channels ${outdated.join(', ')} are out of date, and the bot needs Manage Roles to change them.`,
          );
        }
      },
      (error: unknown): void => logger.error('Could not check who sees the lucy channels:', error),
    );
  }
}
