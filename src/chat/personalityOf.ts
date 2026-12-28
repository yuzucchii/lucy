import type { UsingClient } from 'seyfert';
import { SOUL_MAX_CHARS } from '../config';
import type { Soul } from '../soul';

/**
 * Reads the personality as it goes to whoever writes the reply, and warns the host when it is too long to be used whole.
 *
 * @param client Its log.
 * @param soul The bot's personality.
 * @returns The text.
 */
export async function personalityOf({ logger }: Pick<UsingClient, 'logger'>, soul: Soul): Promise<string> {
  const { text, cut } = await soul.personality();
  if (cut) logger.warn(`The personality file is over ${SOUL_MAX_CHARS} characters; only its start is used.`);
  return text;
}
