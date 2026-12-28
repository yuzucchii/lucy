import type { Answer } from '../answer';
import { NO_MENTIONS, type Reply } from '../discord/reply';
import { splitMessage } from '../discord/split';

/**
 * Makes an answer of a text as it stands: nothing in it is read as the model's marks are.
 *
 * @param text The text, of any length.
 * @returns The messages to send, which ping nobody, and no reactions.
 */
export function plainAnswer(text: string): Answer {
  const replies = splitMessage(text).map((content: string): Reply => ({ content, allowed_mentions: NO_MENTIONS }));
  return { replies, reactions: [] };
}
