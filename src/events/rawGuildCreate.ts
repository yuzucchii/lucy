import { createEvent, type ResolveEventParams, type UsingClient } from 'seyfert';
import { z } from 'zod';
import { tellNextSteps } from '../discord/welcome';

type Guild = ResolveEventParams<'rawGuildCreate'>[0];

/** What Discord said of a server besides what Seyfert's type of it names. */
const cachedGuildSchema = z.object({ unavailable: z.boolean().optional() }).optional();

/**
 * Whether Discord cannot reach the server for now. Then it may name nothing but the id, and Seyfert has the word on
 * that only in its cache.
 */
async function isUnavailable(client: UsingClient, { id, unavailable }: Guild): Promise<boolean> {
  return unavailable ?? cachedGuildSchema.parse(await client.cache.guilds?.raw(id))?.unavailable ?? false;
}

/** Takes the entries of roles that were deleted while the bot was away out of the access list. A failure is logged. */
async function forgetGoneRoles({ botId, logger, roles, services }: UsingClient, { id, name }: Guild): Promise<void> {
  // Asked of Discord: after a lost connection the cache still has the roles that were deleted meanwhile.
  const rolesThere = async (): Promise<string[]> =>
    (await roles.list(id, true)).map((role: { id: string }): string => role.id);
  try {
    await services.access.forgetGoneRoles(botId, id, rolesThere);
  } catch (error) {
    logger.error(
      `Could not check for deleted roles in server "${name}" (${id}); the next start tries again:`,
      error,
    );
  }
}

/**
 * Gives each server the bot is in already its slash commands, and forgets the roles it no longer has: Discord names the
 * servers one by one after connecting. The bot can have been added to one while it was not running, and then the owner
 * is told what to do next. A server that is unavailable is left alone.
 */
export default createEvent({
  data: { name: 'rawGuildCreate' },
  /**
   * @param params The server and the bot.
   * @returns Once all of it is done. Neither the commands nor the roles keep the other from being done.
   */
  async run(...[guild, client]: ResolveEventParams<'rawGuildCreate'>): Promise<void> {
    if (await isUnavailable(client, guild)) return;
    const forgotten = forgetGoneRoles(client, guild);
    try {
      if (await client.services.registrar.register(guild)) await tellNextSteps(client, guild);
    } finally {
      await forgotten;
    }
  },
});
