import { PermissionFlagsBits } from 'seyfert';

/** A permission the bot needs in a server. */
export interface NeededPermission {
  /** Its bit. */
  readonly bit: bigint;
  /** What Discord calls it in the settings of a role. */
  readonly name: string;
  /** What the bot needs it for, as the end of "I need it to …". */
  readonly purpose: string;
}

/**
 * All the bot needs in a server, and what for; the invite link asks for exactly these. Without one of them it does all
 * that does not take it, and whatever does says so. Answers to commands and buttons take no permission at all.
 */
export const NEEDED_PERMISSIONS: readonly NeededPermission[] = [
  {
    bit: PermissionFlagsBits.ViewChannel,
    name: 'View Channels',
    purpose: 'see the channels I am asked in',
  },
  {
    bit: PermissionFlagsBits.ReadMessageHistory,
    name: 'Read Message History',
    purpose: 'find older messages and reply to the one that asked me',
  },
  {
    bit: PermissionFlagsBits.SendMessages,
    name: 'Send Messages',
    purpose: 'answer and send reminders',
  },
  {
    bit: PermissionFlagsBits.SendMessagesInThreads,
    name: 'Send Messages in Threads',
    purpose: 'do the same in threads',
  },
  {
    bit: PermissionFlagsBits.EmbedLinks,
    name: 'Embed Links',
    purpose: 'show a preview of the pages I link to',
  },
  {
    bit: PermissionFlagsBits.AttachFiles,
    name: 'Attach Files',
    purpose: 'send as a file what is too long for a message',
  },
  {
    bit: PermissionFlagsBits.AddReactions,
    name: 'Add Reactions',
    purpose: 'answer with an emoji, and mark a message that has to wait',
  },
  {
    bit: PermissionFlagsBits.Connect,
    name: 'Connect',
    purpose: 'read the text chat of voice channels; I never join a call',
  },
  {
    bit: PermissionFlagsBits.ManageChannels,
    name: 'Manage Channels',
    purpose: 'make my private channel with /init and those of the agents with /spawned',
  },
  {
    // Discord wants it of whoever changes the exceptions of a channel. The bot gives nobody a role.
    bit: PermissionFlagsBits.ManageRoles,
    name: 'Manage Roles',
    purpose: 'show those channels only to the people you let in',
  },
  {
    bit: PermissionFlagsBits.ManageWebhooks,
    name: 'Manage Webhooks',
    purpose: 'post what agents say under their own names',
  },
];

/** The bits of {@link NEEDED_PERMISSIONS} together. */
export const BOT_PERMISSIONS: bigint = NEEDED_PERMISSIONS.reduce(
  (all: bigint, { bit }: NeededPermission): bigint => all | bit,
  0n,
);

/**
 * Finds out what the bot was not given of what it needs.
 *
 * @param held The bot's permissions in a server or a channel.
 * @returns What it lacks, in the order of {@link NEEDED_PERMISSIONS}. An administrator lacks nothing.
 */
export function missingPermissions(held: bigint): NeededPermission[] {
  if (held & PermissionFlagsBits.Administrator) return [];
  return NEEDED_PERMISSIONS.filter(({ bit }: NeededPermission): boolean => !(held & bit));
}

/**
 * The link that adds the bot to a server.
 *
 * @param applicationId The bot's application id.
 * @returns The link.
 */
export function inviteUrl(applicationId: string): string {
  const query = new URLSearchParams({
    client_id: applicationId,
    scope: 'bot applications.commands',
    permissions: BOT_PERMISSIONS.toString(),
    // Add to a server, not to a user account.
    integration_type: '0',
  });
  return `https://discord.com/oauth2/authorize?${query}`;
}
