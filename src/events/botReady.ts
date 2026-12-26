import { createEvent, type ResolveEventParams } from 'seyfert';
import { inviteUrl } from '../discord/invite';

/** Says that the bot is up and how to add it to a server. */
export default createEvent({
  data: { name: 'botReady' },
  /**
   * @param params The bot's user and the bot.
   * @returns Nothing.
   */
  run(...[user, client]: ResolveEventParams<'botReady'>): void {
    client.logger.info(`${user.username} is connected to Discord.`);
    client.logger.info(`Invite it to a server: ${inviteUrl(client.applicationId)}`);
  },
});
