import { z } from 'zod';
import { Refusal } from '../refusal';

/** The application the token belongs to. */
const APPLICATION_URL = 'https://discord.com/api/v10/applications/@me';
/** The form Discord asks clients of its API to identify themselves in. */
const USER_AGENT = 'DiscordBot (https://seyfert.dev, 1.0.0)';

const applicationSchema = z.object({
  bot_public: z.boolean(),
  interactions_endpoint_url: z.string().nullish(),
});

/** How the question is sent: `fetch`, or a stand-in for it. */
export type FetchApplication = (
  url: string,
  init: { headers: Record<string, string> },
) => Promise<Pick<Response, 'ok' | 'status' | 'json'>>;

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
 * @param fetchApplication How Discord is asked.
 * @param start Starts the bot.
 * @returns Once it has started. Throws a {@link Refusal} that says what to do when it is not started.
 */
export async function startIfApplicationFits(
  token: string,
  fetchApplication: FetchApplication,
  start: () => Promise<void>,
): Promise<void> {
  const response = await fetchApplication(APPLICATION_URL, {
    headers: { authorization: `Bot ${token}`, 'user-agent': USER_AGENT },
  });
  if (response.status === 401) {
    throw new Refusal('The bot did not start: Discord rejected the token. Check DISCORD_API_KEY in .env.');
  }
  if (!response.ok) {
    throw new Refusal(
      `The bot did not start: Discord did not say whether its application is public (HTTP ${response.status}).`,
    );
  }
  const application = applicationSchema.safeParse(await response.json());
  if (!application.success) {
    throw new Refusal('The bot did not start: Discord did not say whether its application is public.');
  }
  if (application.data.bot_public) throw new Refusal(PUBLIC_BOT);
  if (application.data.interactions_endpoint_url) throw new Refusal(ENDPOINT_SET);
  await start();
}
