import { createEvent, type ResolveEventParams } from 'seyfert';
import { inviteUrl } from '../discord/invite';
import { startServices } from '../lifecycle';

/**
 * Says that the bot is up and how to add it to a server, and when it is in none. Starts what the bot does by itself,
 * and removes slash commands an earlier version registered globally.
 */
export default createEvent({
  data: { name: 'botReady' },
  /**
   * @param params The bot's user and the bot.
   * @returns Once the global commands are gone.
   */
  async run(...[user, client]: ResolveEventParams<'botReady'>): Promise<void> {
    client.logger.info(`${user.username} is connected to Discord.`);
    client.logger.info(`Invite it to a server: ${inviteUrl(client.applicationId)}`);
    if ((await client.cache.guilds?.count()) === 0) {
      client.logger.warn(
        'The bot is in no server, so no slash commands are registered anywhere. Open the invite link above and add it to yours.',
      );
    }
    startServices(client.services);
    await client.services.registrar.removeGlobal();
  },
});
