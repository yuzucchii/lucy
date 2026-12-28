import { createEvent, type ResolveEventParams } from 'seyfert';

/** Takes the entry of a deleted role out of the access list. */
export default createEvent({
  data: { name: 'guildRoleDelete' },
  /**
   * @param params The role, or only its id and its server's when the cache does not have it, and the bot.
   * @returns Once its entry is gone.
   */
  async run(...[role, client]: ResolveEventParams<'guildRoleDelete'>): Promise<void> {
    const roleId = 'roleId' in role ? role.roleId : role.id;
    await client.services.access.forgetRole(client.botId, role.guildId, roleId);
  },
});
