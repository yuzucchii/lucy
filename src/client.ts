import { Client } from 'seyfert';
import { middlewares } from './discord/membersOnly';
import { NO_MENTIONS } from './discord/reply';

/**
 * Builds the Seyfert client as the bot uses it.
 *
 * @returns The client, not yet started.
 */
export function createClient(): Client {
  // No `commands.prefix`: Seyfert then runs no command from anything typed in chat.
  // `allowedMentions` is also the default for anything sent without its own setting.
  const client = new Client({ allowedMentions: NO_MENTIONS, globalMiddlewares: ['membersOnly'] });
  // Messages are kept in the database; Seyfert's own copy in memory would only grow.
  client.setServices({ cache: { disabledCache: { messages: true } }, middlewares });
  return client;
}
