import { ChannelType, PermissionFlagsBits } from 'seyfert';
import { NEEDED_PERMISSIONS, type NeededPermission } from '../discord/invite';

/** The channel somebody asks in, as Discord describes it with the command itself. */
export interface Place {
  /** What the bot may do there. */
  readonly permissions: bigint;
  /** What kind of channel it is. */
  readonly type: ChannelType;
}

/** Whether the bot can read and write in a channel. */
export interface HereState {
  /** Whether it can read what is written there. */
  readonly canRead: boolean;
  /** Whether it can write there. */
  readonly canWrite: boolean;
  /** What it lacks for that. */
  readonly missing: readonly NeededPermission[];
}

const THREADS: ReadonlySet<ChannelType> = new Set([
  ChannelType.PublicThread,
  ChannelType.PrivateThread,
  ChannelType.AnnouncementThread,
]);
const VOICE: ReadonlySet<ChannelType> = new Set([ChannelType.GuildVoice, ChannelType.GuildStageVoice]);

/**
 * Finds out whether the bot can read and write in a channel.
 *
 * @param place The channel.
 * @returns Whether it can, and what it lacks.
 */
export function readHere({ permissions, type }: Place): HereState {
  // The chat of a voice channel is only open to those who may connect.
  const see = PermissionFlagsBits.ViewChannel | (VOICE.has(type) ? PermissionFlagsBits.Connect : 0n);
  const read = see | PermissionFlagsBits.ReadMessageHistory;
  const write = see | (THREADS.has(type) ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages);
  const lacking = permissions & PermissionFlagsBits.Administrator ? 0n : (read | write) & ~permissions;
  return {
    canRead: !(lacking & read),
    canWrite: !(lacking & write),
    missing: NEEDED_PERMISSIONS.filter(({ bit }: NeededPermission): boolean => (lacking & bit) !== 0n),
  };
}
