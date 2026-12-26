import { createEvent, type ResolveEventParams } from 'seyfert';

/** Forgets a deleted channel, its messages and its threads. */
export default createEvent({
  data: { name: 'channelDelete' },
  /**
   * @param params The channel and the bot.
   * @returns Once it is forgotten.
   */
  async run(...[channel, client]: ResolveEventParams<'channelDelete'>): Promise<void> {
    const gone = await client.services.store.deleteChannel(channel.id);
    await client.services.profiles.forgetChannels(gone);
    await client.services.agentChannels.forget(channel.id);
    await client.services.lucy.forget(channel.id);
  },
});
