import type { UsingClient } from 'seyfert';
import { actorIn } from './actor';

/** Whether someone may ask the bot in a server. When Discord does not say who they are there, they may not. */
async function mayAskIn(client: UsingClient, guildId: string, userId: string): Promise<boolean> {
  try {
    const actor = await actorIn(client, guildId, userId);
    return actor !== undefined && client.services.access.can(actor, 'chat');
  } catch (error) {
    client.logger.warn(`Could not look up who Discord user ${userId} is in server ${guildId}:`, error);
    return false;
  }
}

/**
 * Says what to answer someone who writes to the bot directly. It answers in servers only, where it can tell who may use
 * it and what they may read, so they are told where to ask.
 *
 * @param client The connected bot.
 * @param userId Who wrote to it.
 * @returns What to answer; undefined for whoever may not ask in any server, who gets no response here either.
 */
export async function whereToAsk(client: UsingClient, userId: string): Promise<string | undefined> {
  let how: string | undefined;
  for (const { id } of (await client.cache.guilds?.valuesRaw()) ?? []) {
    if (!(await mayAskIn(client, id, userId))) continue;
    how = 'Mention me in a channel there';
    const lucy = await client.services.lucy.channelIn(id);
    if (lucy === undefined) continue;
    how = `Write to me in <#${lucy}>`;
    break;
  }
  if (how === undefined) return undefined;
  return `I answer in the server, not here. ${how}, or use \`/ask\` with \`private:True\` there if only you shall see the answer.`;
}
