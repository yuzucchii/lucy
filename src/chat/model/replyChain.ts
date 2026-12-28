import { type APIMessage, MessageReferenceType, SeyfertError, Transformers, type UsingClient } from 'seyfert';
import { DISCORD_WAIT_MS, LIMITS } from '../../config';
import { toStoredMessage } from '../../discord/record';
import { inTime } from '../../inTime';
import type { StoredMessage } from '../../storage/messageStore';
import type { Invocation } from '../invocation';
import { type Part, part, type ReadPart } from './part';

/** Asks Discord for a message, which comes with the one it replies to. Undefined when it is gone. */
async function fetchMessage(client: UsingClient, channelId: string, id: string): Promise<APIMessage | undefined> {
  try {
    return await client.proxy.channels(channelId).messages(id).get();
  } catch (error) {
    if (error instanceof SeyfertError && error.metadata?.status === 404) return undefined;
    throw error;
  }
}

/** The id of the message that a message replies to, if it replies to any. */
function repliedToBy({ message_reference: reference, channel_id: channelId }: APIMessage): string | undefined {
  // A forwarded message names another one too, and a reply never leaves its channel.
  if (reference?.type === MessageReferenceType.Forward || reference?.channel_id !== channelId) return undefined;
  return reference.message_id;
}

/** Gives a message and then what it replies to, one after another, until one replies to nothing or is gone. */
async function* follow(client: UsingClient, channelId: string, id: string): AsyncGenerator<APIMessage, void> {
  let next: string | undefined = id;
  while (next !== undefined) {
    const message = await fetchMessage(client, channelId, next);
    if (!message) return;
    yield message;
    const { referenced_message: before } = message;
    if (before) yield before;
    // Discord says null of one that is gone, and nothing at all when it did not look for it.
    next = before === null ? undefined : repliedToBy(before ?? message);
  }
}

/**
 * Reads the messages a question replies to: the one it answers directly, what that one replied to, and so on. Only
 * Discord knows what a message replies to, and it gives two messages for each request.
 *
 * @param client The connected bot.
 * @param invocation The question.
 * @param stored The message it replies to directly as the bot has stored it, for when Discord does not give it in time.
 * @param read Reads a part that only helps.
 * @returns The messages, oldest first: what was there in time, up to one that is gone.
 */
export async function replyChain(
  client: UsingClient,
  { guildId, channelId, replyToId, signal }: Invocation,
  stored: Promise<StoredMessage | undefined>,
  read: ReadPart,
): Promise<Part<readonly StoredMessage[]>> {
  if (replyToId === undefined) return part([]);
  const chain: StoredMessage[] = [];
  /** Set once the answer goes on without the rest, whether it was too slow or the answer was stopped. */
  let over = false;
  const gather = async (): Promise<true> => {
    let count = 0;
    for await (const message of follow(client, channelId, replyToId)) {
      if (over) break;
      const readable = toStoredMessage(Transformers.Message(client, message), guildId, client.botId);
      if (readable) chain.unshift(readable);
      if (++count === LIMITS.replyChain) break;
    }
    return true;
  };
  const { value: whole } = await read(
    'the messages a question replies to',
    async (): Promise<Part<boolean>> => {
      const onLateFailure = (error: unknown): void =>
        client.logger.error('Could not read the messages a question replies to, after its answer went without them:', error);
      const done = await inTime(gather(), DISCORD_WAIT_MS, { signal, onLateFailure });
      if (!done) client.logger.warn('Discord did not give all the messages a question replies to in time.');
      return part(done ?? false);
    },
    part(false),
  );
  over = true;
  if (whole) return part(chain);
  // Discord did not say that the first one is gone, so what is stored of it still counts.
  const direct = chain.length ? undefined : await stored;
  return part(direct ? [direct] : chain, 'Not all of the messages that this question replies to could be read.');
}
