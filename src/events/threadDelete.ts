import { createEvent, type ResolveEventParams } from 'seyfert';

/** Forgets a deleted thread and its messages. */
export default createEvent({
  data: { name: 'threadDelete' },
  /**
   * @param params The thread and the bot.
   * @returns Once it is forgotten.
   */
  async run(...[thread, client]: ResolveEventParams<'threadDelete'>): Promise<void> {
    const gone = await client.services.store.deleteChannel(thread.id);
    await client.services.profiles.forgetChannels(gone);
  },
});
