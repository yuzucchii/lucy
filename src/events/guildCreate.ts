import { createEvent, type ResolveEventParams } from 'seyfert';
import { tellNextSteps } from '../discord/welcome';

/**
 * Gives a server its slash commands when the bot joins it, or when it is back from an outage, and tells the owner what
 * to do next in one that is new.
 */
export default createEvent({
  data: { name: 'guildCreate' },
  /**
   * @param params The server and the bot.
   * @returns Once the server has them and the owner knows.
   */
  async run(...[guild, client]: ResolveEventParams<'guildCreate'>): Promise<void> {
    if (await client.services.registrar.register(guild)) await tellNextSteps(client, guild);
  },
});
