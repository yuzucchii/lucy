import { askWeb, canBeKey, type WebAnswer, type WebRequest } from '../webAnswer';

/** The application the token belongs to. */
const APPLICATION_URL = 'https://discord.com/api/v10/applications/@me';
/** The form Discord asks clients of its API to identify themselves in. */
const USER_AGENT = 'DiscordBot (https://seyfert.dev, 1.0.0)';

/**
 * Asks Discord about the application a token belongs to.
 *
 * @param token The bot's token.
 * @param request How Discord is asked.
 * @param stopped Ends the request early. Without it only the time limit does.
 * @returns The answer. It has the status 401 when Discord rejects the token, and also when it is a text that cannot be
 *   sent and so is no token. Rejects only when `stopped` ended it.
 */
export async function askApplication(token: string, request: WebRequest, stopped?: AbortSignal): Promise<WebAnswer> {
  if (!canBeKey(token)) return { status: 401, body: undefined };
  return askWeb(request, APPLICATION_URL, { authorization: `Bot ${token}`, 'user-agent': USER_AGENT }, stopped);
}
