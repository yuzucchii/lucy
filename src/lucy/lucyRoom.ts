import { ChannelType, PermissionFlagsBits, type UsingClient } from 'seyfert';
import type { AccessAudience, AccessList } from '../access';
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
import type { AskedInTurn } from './inTurn';
import { JoinedQuestions } from './joinedQuestions';
import { Turns } from './turns';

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
  /** The turns in which each person is answered. */
  readonly turns = new Turns<AskedInTurn>();
  /** Which messages were answered as one question, for when that is tried again. */
  readonly joined = new JoinedQuestions();
  /** Making and securing take their turn, so that nothing is made twice. */
  private readonly inTurn: SerialQueue = serialQueue();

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
   * Finds the channel of a server in which the bot answers without a mention.
   *
   * @param guildId The server.
   * @returns The id of the channel, or undefined where `/init` was not used.
   */
  async channelIn(guildId: string): Promise<string | undefined> {
    return (await this.options.store.ofGuild(guildId))?.channelId;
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
    access.requireOwner(userId);
    return this.inTurn(async (): Promise<InitReport> => {
      const server = await viewServer(client, guildId, access.audience(guildId, 'chat'));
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
   * Puts the permissions of every server's channel right, for what changed on the list, also while the bot was down.
   * Changing them takes Manage Roles, which a host may have kept from the bot.
   *
   * @returns The channels that are not as they should be and stay so.
   */
  async secure(): Promise<string[]> {
    return this.inTurn(async (): Promise<string[]> => {
      const { client, store, access } = this.options;
      const channels: LucyChannel[] = await store.all();
      const allowedIn = (guildId: string): AccessAudience => access.audience(guildId, 'chat');
      return keepAllPrivate(client, channels, allowedIn, BOT_ALSO);
    });
  }

  /**
   * Stops treating a channel as a server's, because it is gone.
   *
   * @param channelId The channel.
   * @returns Once it is forgotten.
   */
  async forget(channelId: string): Promise<void> {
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
