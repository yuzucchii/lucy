import { type Message, SeyfertError, type UsingClient } from 'seyfert';
import { DISCORD_WAIT_MS } from '../config';
import { toStoredMessage } from '../discord/record';
import { type IncomingFile, incomingFiles } from '../files';
import { inTime } from '../inTime';
import { Refusal } from '../refusal';
import type { StoredMessage } from '../storage/messageStore';
import { untilStopped } from '../tools/untilStopped';
import type { DigestRequest } from './request';

/** A message somebody used a menu on. */
export interface PointedAt {
  /** The message. */
  readonly message: StoredMessage;
  /** The message it replies to. */
  readonly repliesTo?: string;
  /** Its files. */
  readonly files: readonly IncomingFile[];
}

/** How long a message is kept for the form that asks about it: Discord takes what follows an interaction so long. */
const KEPT_MS = 15 * 60_000;

/** A message that waits for a form to be sent. */
interface Kept {
  readonly message: Message;
  readonly until: number;
}

/**
 * The message each person opened the form for last, by bot. A form carries nothing but an id, and Discord does not give
 * the bot every message people can see. Nothing of it is written down.
 */
const kept = new WeakMap<UsingClient, Map<string, Kept>>();

/**
 * Keeps the message someone opens the form for, as Discord gave it with the menu.
 *
 * @param client The connected bot.
 * @param userId Who opens it.
 * @param message The message.
 */
export function keepFor(client: UsingClient, userId: string, message: Message): void {
  const now = client.services.now();
  const mine = kept.get(client) ?? new Map<string, Kept>();
  for (const [person, { until }] of mine) if (until <= now) mine.delete(person);
  mine.set(userId, { message, until: now + KEPT_MS });
  kept.set(client, mine);
}

/** Takes the message that was kept for someone, if it is the one they mean. */
function takeKept(client: UsingClient, { asker, channelId }: DigestRequest, messageId: string): Message | undefined {
  const mine = kept.get(client);
  const found = mine?.get(asker.id);
  if (!found || found.message.id !== messageId || found.message.channelId !== channelId) return undefined;
  mine?.delete(asker.id);
  return found.until > client.services.now() ? found.message : undefined;
}

/** What Discord says of a message that is gone. */
const GONE = 404;

/** Asks Discord for a message as it is now. Undefined when it does not give it, or not in time. */
async function askDiscord(client: UsingClient, channelId: string, messageId: string): Promise<Message | undefined> {
  try {
    const message = await inTime(client.messages.fetch(messageId, channelId, true), DISCORD_WAIT_MS);
    if (!message) client.logger.warn(`Discord did not give message ${messageId} in time.`);
    return message;
  } catch (error) {
    if (error instanceof SeyfertError && error.metadata?.status === GONE) {
      throw new Refusal('That message is gone, so there is nothing left to ask about.');
    }
    client.logger.warn(`Discord does not give message ${messageId}:`, error);
    return undefined;
  }
}

/**
 * Describes a message that Discord gave.
 *
 * @param client The connected bot.
 * @param guildId Its server.
 * @param message The message.
 * @returns What can be read of it. Rejects one that has nothing to read, such as a note that somebody joined, with a
 *   {@link Refusal}.
 */
export function pointedAt(client: UsingClient, guildId: string, message: Message): PointedAt {
  const stored = toStoredMessage(message, guildId, client.botId);
  if (!stored) throw new Refusal('There is nothing to read in that message.');
  return {
    message: stored,
    repliesTo: message.referencedMessage?.id,
    files: incomingFiles(message.attachments),
  };
}

/**
 * Finds the message a sent form asks about: as Discord has it now, or else as it was when the form was opened, or as
 * the bot has stored it.
 *
 * @param client The connected bot.
 * @param request Who asks, and in the channel of the message.
 * @param messageId The message, by the custom id of the form: it can name any.
 * @param signal Fires when nobody waits for it any more.
 * @returns The message. Rejects with a {@link Refusal} when it is not in that channel or cannot be found.
 */
export async function findPointedAt(
  client: UsingClient,
  request: DigestRequest,
  messageId: string,
  signal: AbortSignal | undefined,
): Promise<PointedAt> {
  const { guildId, channelId } = request;
  const asOpened = takeKept(client, request, messageId);
  const message = (await untilStopped(askDiscord(client, channelId, messageId), signal)) ?? asOpened;
  if (message?.channelId === channelId) return pointedAt(client, guildId, message);
  const stored = await client.services.store.get(messageId);
  if (stored?.channelId === channelId && stored.guildId === guildId) return { message: stored, files: [] };
  throw new Refusal('I can no longer find that message. Open its menu and ask once more.');
}
