import { createEvent, GatewayCloseCodes, type ResolveEventParams } from 'seyfert';
import { stopServices } from '../lifecycle';

/** Close codes the gateway will answer the same way again, with what the owner has to do. */
const FATAL: Partial<Record<number, string>> = {
  [GatewayCloseCodes.AuthenticationFailed]: 'Discord rejected the token. Check DISCORD_API_KEY in .env.',
  [GatewayCloseCodes.DisallowedIntents]:
    'Enable "Message Content Intent": Discord Developer Portal > your application > Bot > Privileged Gateway Intents.',
};

/** Stops the bot when reconnecting cannot help. */
export default createEvent({
  data: { name: 'shardDisconnect' },
  /**
   * @param params Why the connection closed, and the bot.
   * @returns Once the bot is stopped, if it has to be.
   */
  async run(...[{ code }, client]: ResolveEventParams<'shardDisconnect'>): Promise<void> {
    const reason = FATAL[code];
    if (!reason) return;
    client.logger.fatal(reason);
    process.exitCode = 1;
    client.gateway.disconnectAll();
    await stopServices(client.services);
  },
});
