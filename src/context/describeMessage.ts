import type { StoredMessage } from '../storage/messageStore';
import { inZone } from '../time/zone';
import { channelLabel, continued, personName } from './prompt/material';

/** For whom a message is described, and how much of it. */
export interface MessageView {
  /** The bot's own Discord user id: its messages are those of `you`, and who mentions it mentions `@you`. */
  readonly botId?: string;
  /** The time zone of the time; UTC when absent. */
  readonly timeZone?: string;
  /** Shortens its text; it stays whole when absent. */
  readonly shorten?: (text: string) => string;
}

/**
 * A message the way the model reads it.
 *
 * @param message The message.
 * @param ref The number under which the model can cite it.
 * @param channelName The name of its channel, without the `#`.
 * @param view For whom it is described, and how much of it.
 * @returns Its number, time, channel, author and text. Only the first line is not indented.
 */
export function describeMessage(
  message: StoredMessage,
  ref: number,
  channelName: string,
  { botId, timeZone = 'UTC', shorten }: MessageView = {},
): string {
  const time = shortTime(message.createdAt, timeZone);
  const author = message.authorId === botId ? 'you' : personName(message.authorName);
  const files = message.attachments.map((a: StoredMessage['attachments'][number]): string => a.name).join(', ');
  // The model does not know its user id, so a mention of it would say nothing.
  const content = botId ? message.content.replace(new RegExp(`<@!?${botId}>`, 'g'), '@you') : message.content;
  const body = [content, message.extraText, files && `(files: ${files})`].filter(Boolean).join('\n');
  // Indented continuation lines cannot pass for another message's header.
  return `[#${ref}] ${time} ${channelLabel(channelName)} ${author}: ${continued(shorten ? shorten(body) : body)}`;
}

/**
 * A moment as it stands with each message.
 *
 * @param at The moment, in milliseconds since 1970.
 * @param timeZone The time zone.
 * @returns Such as `2026-12-26 21:40`.
 */
export function shortTime(at: number, timeZone: string): string {
  return inZone(at, timeZone).toPlainDateTime().toString({ smallestUnit: 'minute' }).replace('T', ' ');
}
