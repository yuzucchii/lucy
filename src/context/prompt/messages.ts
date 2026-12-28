import type { StoredMessage } from '../../storage/messageStore';
import { describeMessage } from '../describeMessage';
import { cutMiddle, cutMiddleTo, estimateTokens } from '../tokens';
import type { ContextInput } from './input';

/** Characters that are kept of a longer message of the history, so that it does not crowd out the others. */
const HISTORY_CHARS = 1_200;
/** A number that is as long as the longest: which one a message gets is known once all are chosen. */
const ANY_REF = 999;

/** Writes messages as they stand in one prompt. */
export interface MessageWriter {
  /** The message under its number. */
  readonly write: (message: StoredMessage, ref: number) => string;
  /** What it takes, with the end of its line. */
  readonly cost: (message: StoredMessage) => number;
}

/**
 * Makes what writes the messages of a prompt. The question is most likely about the message it replies to directly, so
 * that one is cut only when there is no room for it. All others are cut in the middle when they are very long.
 *
 * @param input Whose messages are those of `you`, how channels are called, in which zone the times are and what the
 *   question replies to.
 * @param room The most that the message replied to may take.
 * @returns What writes them.
 */
export function messageWriter(
  { botId, timeZone, channelName, replyChain }: Pick<ContextInput, 'botId' | 'timeZone' | 'channelName' | 'replyChain'>,
  room: number,
): MessageWriter {
  const direct = replyChain?.at(-1);
  const describe = (message: StoredMessage, ref: number, shorten: (text: string) => string): string =>
    describeMessage(message, ref, channelName(message.channelId), { botId, timeZone, shorten });
  const costOf = (message: StoredMessage, shorten: (text: string) => string): number =>
    estimateTokens(describe(message, ANY_REF, shorten)) + 1;
  const shortenFor =
    (message: StoredMessage): ((text: string) => string) =>
    (text: string): string =>
      message.id === direct?.id
        ? cutMiddle(text, room, (cut: string): number => costOf(message, (): string => cut))
        : cutMiddleTo(text, HISTORY_CHARS);
  return {
    write: (message: StoredMessage, ref: number): string => describe(message, ref, shortenFor(message)),
    cost: (message: StoredMessage): number => costOf(message, shortenFor(message)),
  };
}

/**
 * Puts messages in the order in which they were written, which is that of their ids.
 *
 * @param messages The messages.
 * @returns The same, oldest first.
 */
export function byTime(messages: readonly StoredMessage[]): StoredMessage[] {
  return messages.toSorted((a: StoredMessage, b: StoredMessage): number => Number(BigInt(a.id) - BigInt(b.id)));
}
