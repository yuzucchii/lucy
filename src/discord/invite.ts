import { PermissionFlagsBits } from 'seyfert';

/**
 * All the bot does: see channels, read their history and answer in them and in threads, and for `/spawned` make
 * channels and the webhooks agents post through.
 */
export const BOT_PERMISSIONS: bigint =
  PermissionFlagsBits.ViewChannel |
  PermissionFlagsBits.ReadMessageHistory |
  PermissionFlagsBits.SendMessages |
  PermissionFlagsBits.SendMessagesInThreads |
  PermissionFlagsBits.ManageChannels |
  PermissionFlagsBits.ManageWebhooks;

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
