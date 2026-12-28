import { SeyfertError } from 'seyfert';
import { z } from 'zod';

/** What Seyfert says about an answer of Discord that is an error. */
const refusalSchema = z.object({
  status: z.number(),
  response: z.object({ code: z.number() }).optional().catch(undefined),
});

/** The errors of the 400s that pass: a token that is not taken, a request that took too long, too many requests. */
const PASSING: ReadonlySet<number> = new Set([401, 408, 429]);

/** Discord's "You are opening direct messages too fast". */
const DIRECT_TOO_FAST = 40003;

const FORBIDDEN = 403;

/**
 * Discord's codes for what it forbids until somebody changes a setting. Any other 403 can come from something that is in
 * the way for a while, such as a block of the bot's network.
 */
const FORBIDDEN_FOR_GOOD: ReadonlySet<number> = new Set([
  // Explicit content cannot be sent to this person.
  20009,
  // The bot has no access.
  50001,
  // This person cannot be written to.
  50007,
  // The bot lacks a permission.
  50013,
  // This person shares no server with the bot.
  50278,
]);

/**
 * Says whether Discord has refused something in a way that trying again does not change, such as a channel that is gone
 * or closed to the bot, or a person who takes no direct messages. Everything else may pass: Discord being down, the
 * network, a rate limit, a 403 that does not say what is forbidden.
 *
 * @param error What a call failed with.
 * @returns Whether it is refused for good.
 */
export function isRefusedForGood(error: unknown): boolean {
  const { data } = refusalSchema.safeParse(error instanceof SeyfertError ? error.metadata : undefined);
  const code = data?.response?.code;
  if (!data || code === DIRECT_TOO_FAST) return false;
  if (data.status === FORBIDDEN) return code !== undefined && FORBIDDEN_FOR_GOOD.has(code);
  return data.status >= 400 && data.status < 500 && !PASSING.has(data.status);
}
