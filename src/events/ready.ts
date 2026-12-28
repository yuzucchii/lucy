import { ActivityType, createEvent, PresenceUpdateStatus, type ResolveEventParams } from 'seyfert';

/**
 * Makes channels catch up again, and writes the line under the bot's name, which Discord forgets with each session.
 * Fires for every new gateway session, not for a resumed one.
 */
export default createEvent({
  data: { name: 'ready' },
  /**
   * @param params The bot's user and the bot.
   * @returns Once Discord has the line.
   */
  async run(...[, client]: ResolveEventParams<'ready'>): Promise<void> {
    const { history, statusText } = client.services;
    history.newSession();
    const state = statusText.trim();
    if (!state) return;
    await client.gateway.setPresence({
      since: null,
      // Discord shows only the state of a custom status, and refuses one without a name.
      activities: [{ name: 'Custom Status', type: ActivityType.Custom, state }],
      status: PresenceUpdateStatus.Online,
      afk: false,
    });
  },
});
