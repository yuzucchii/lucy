import { createEvent, type ResolveEventParams } from 'seyfert';
import { rememberChannel } from '../discord/channels';
import { toStoredMessage } from '../discord/record';

/** Stores the new version of an edited message. */
export default createEvent({
  data: { name: 'messageUpdate' },
  /**
   * @param params The new and the old message, and the bot.
   * @returns Once the edit is stored.
   */
  async run(...[[message], client]: ResolveEventParams<'messageUpdate'>): Promise<void> {
    const { guildId } = message;
    // An update without an author carries no message, only a change to its embeds.
    if (!guildId || !message.author) return;
    const stored = toStoredMessage(message, guildId, client.botId);
    if (!stored) return;
    const { store, profiles } = client.services;
    await rememberChannel(client, store, guildId, message.channelId);
    const before = await store.get(stored.id);
    await store.upsert([stored]);
    // What was noted from the old words no longer holds.
    if (before && before.content !== stored.content) await profiles.forgetMessages([stored.id]);
  },
});
