import { createEvent, type ResolveEventParams } from 'seyfert';

/** Gives each server the bot is in already its slash commands: Discord names them one by one after connecting. */
export default createEvent({
  data: { name: 'rawGuildCreate' },
  /**
   * @param params The server and the bot.
   * @returns Once the server has them.
   */
  async run(...[guild, client]: ResolveEventParams<'rawGuildCreate'>): Promise<void> {
    await client.services.registrar.register(guild);
  },
});
