import { createEvent, type ResolveEventParams } from 'seyfert';

/** Gives a server its slash commands when the bot joins it, or when it is back from an outage. */
export default createEvent({
  data: { name: 'guildCreate' },
  /**
   * @param params The server and the bot.
   * @returns Once the server has them.
   */
  async run(...[guild, client]: ResolveEventParams<'guildCreate'>): Promise<void> {
    await client.services.registrar.register(guild);
  },
});
