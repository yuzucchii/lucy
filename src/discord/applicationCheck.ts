import { z } from 'zod';
import { Refusal } from '../refusal';
import type { WebRequest } from '../webAnswer';
import { askApplication } from './ownApplication';

const applicationSchema = z.object({
  bot_public: z.boolean(),
  interactions_endpoint_url: z.string().nullish(),
});

const PUBLIC_BOT = [
  'The bot did not start: its Discord application is public, so anyone could add it to their server.',
  'To turn that off, open https://discord.com/developers/applications and choose the application:',
  '1. Under "Installation", set "Install Link" to "None" and save. Discord refuses the next step otherwise.',
  '2. Under "Bot", turn off "Public Bot" and save.',
  'Then start the bot again.',
].join('\n');

const ENDPOINT_SET = [
  'The bot did not start: its Discord application has an "Interactions Endpoint URL", so Discord sends every slash',
  'command there and none to this bot: each would answer "The application did not respond".',
  'Open https://discord.com/developers/applications, choose the application, under "General Information" empty',
  '"Interactions Endpoint URL", save, and start the bot again.',
].join('\n');

/**
 * Starts the bot only when its application is private and Discord sends it the commands people run. When that
 * cannot be found out, it does not start either.
 *
 * @param token The bot's token.
 * @param request How Discord is asked.
 * @param start Starts the bot.
 * @returns Once it has started. Throws a {@link Refusal} that says what to do when it is not started.
 */
export async function startIfApplicationFits(
  token: string,
  request: WebRequest,
  start: () => Promise<void>,
): Promise<void> {
  const answer = await askApplication(token, request);
  if (answer.status === undefined) {
    throw new Refusal(
      `The bot did not start: it could not reach Discord (${answer.why}). Check the internet connection, then start it again.`,
    );
  }
  if (answer.status === 401) {
    throw new Refusal('The bot did not start: Discord rejected the token. Check DISCORD_API_KEY in .env.');
  }
  if (answer.status !== 200) {
    throw new Refusal(
      `The bot did not start: Discord did not say whether its application is public (HTTP ${answer.status}).`,
    );
  }
  const application = applicationSchema.safeParse(answer.body);
  if (!application.success) {
    throw new Refusal('The bot did not start: Discord did not say whether its application is public.');
  }
  if (application.data.bot_public) throw new Refusal(PUBLIC_BOT);
  if (application.data.interactions_endpoint_url) throw new Refusal(ENDPOINT_SET);
  await start();
}
