import { createEvent, type ResolveEventParams } from 'seyfert';

/** Forgets messages that were deleted together. */
export default createEvent({
  data: { name: 'messageDeleteBulk' },
  /**
   * @param params The ids of the messages and the bot.
   * @returns Once they are forgotten.
   */
  async run(...[{ ids }, client]: ResolveEventParams<'messageDeleteBulk'>): Promise<void> {
    await client.services.store.delete(ids);
    await client.services.profiles.forgetMessages(ids);
  },
});
