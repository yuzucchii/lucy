import type { UsingClient } from 'seyfert';
import { Refusal } from '../refusal';

/**
 * What to tell the user when a command, form or button failed. Anything but a refusal goes to the log.
 *
 * @param logger Where failures go.
 * @param error What went wrong.
 * @returns The reply.
 */
export function explain(logger: UsingClient['logger'], error: unknown): string {
  if (error instanceof Refusal) return error.message.slice(0, 2000);
  logger.error(error);
  return "That failed. The bot's log has the details.";
}
