import { createEvent, type ResolveEventParams } from 'seyfert';

/** Makes channels catch up again. Fires for every new gateway session, not for a resumed one. */
export default createEvent({
  data: { name: 'ready' },
  /**
   * @param params The bot's user and the bot.
   * @returns Nothing.
   */
  run(...[, client]: ResolveEventParams<'ready'>): void {
    client.services.history.newSession();
  },
});
