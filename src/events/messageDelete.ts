import { createEvent, type ResolveEventParams } from 'seyfert';

/** Forgets a message deleted in a server and what was noted from it. */
export default createEvent({
  data: { name: 'messageDelete' },
  /**
   * @param params The message and the bot.
   * @returns Once it is forgotten.
   */
  async run(...[message, client]: ResolveEventParams<'messageDelete'>): Promise<void> {
    // Of a direct message nothing was stored, and that it was deleted is not to be either.
    if (!message.guildId) return;
    await client.services.store.delete([message.id]);
    // After the store: a note being made from the message is then either dropped here or not written at all.
    await client.services.profiles.forgetMessages([message.id]);
  },
});
