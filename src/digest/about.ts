import type { UsingClient } from 'seyfert';
import type { Answer, AnswerHooks } from '../answer';
import type { Invocation } from '../chat/invocation';
import { channelNameOf } from '../chat/model/channels';
import { AnswerClock } from '../chat/model/clock';
import { questionFiles } from '../chat/model/files';
import { type Part, part, partReader, type ReadPart } from '../chat/model/part';
import { replyChain } from '../chat/model/replyChain';
import { displayName } from '../discord/record';
import type { StoredMessage } from '../storage/messageStore';
import { aboutPrompt } from './aboutPrompt';
import { askForDigest } from './ask';
import { requireReadable } from './channels';
import { DIGEST_LIMITS } from './limits';
import { personalityFor, timeZoneFor } from './person';
import { findPointedAt } from './pointedAt';
import type { DigestRequest } from './request';

/** What was said right before and right after a message. */
interface Around {
  readonly before: readonly StoredMessage[];
  readonly after: readonly StoredMessage[];
}

/** Reads what was said around a message, which need not be stored itself, once the latest of its channel is loaded. */
function readAround(client: UsingClient, { guildId, channelId }: DigestRequest, id: string, read: ReadPart): Promise<Part<Around>> {
  const { store, history } = client.services;
  return read(
    `what was said around message ${id}`,
    async (): Promise<Part<Around>> => {
      await read(`the history of channel ${channelId}`, async () => part(await history.sync(channelId, guildId)), part(undefined));
      const side = { channelIds: [channelId], limit: DIGEST_LIMITS.around };
      const [before, after] = await Promise.all([
        store.list({ ...side, beforeId: id }),
        store.list({ ...side, afterId: id, earliest: true }),
      ]);
      return part({ before, after });
    },
    part({ before: [], after: [] }, 'What was said around the message could not be read.'),
  );
}

/**
 * Answers a question about one message, from what was said around it, the messages it replies to and its files.
 *
 * @param client The connected bot.
 * @param request Who asks, and in the channel of the message.
 * @param messageId The message.
 * @param question What they ask; empty when they want it explained.
 * @param hooks Who is told of the answer while it is written.
 * @returns What to send. Rejects with a refusal when they cannot read the message, or when their daily limit is used up.
 */
export async function askAboutMessage(
  client: UsingClient,
  request: DigestRequest,
  messageId: string,
  question: string,
  hooks: AnswerHooks,
): Promise<Answer> {
  const { services } = client;
  const { signal } = hooks;
  const { guildId, channelId, asker } = request;
  const clock = new AnswerClock(client, services, asker.id);
  await requireReadable(client, request);
  const { message, repliesTo, files } = await findPointedAt(client, request, messageId, signal);
  // Before its files are fetched, which is work that nobody gets once their limit is used up.
  await services.usage.require(asker);

  const read = partReader(client, signal);
  const invocation: Invocation = { ...hooks, ...request, question, replyToId: repliesTo, repliedFiles: files };
  const stored = read(
    'the message that a message replies to',
    async (): Promise<Part<StoredMessage | undefined>> =>
      part(repliesTo === undefined ? undefined : await services.store.get(repliesTo)),
    part(undefined),
  );
  const [chain, around, contents, personality, timeZone, name] = await Promise.all([
    replyChain(client, invocation, stored.then(({ value }: Part<StoredMessage | undefined>) => value), read),
    readAround(client, request, message.id, read),
    questionFiles(services, invocation, read),
    personalityFor(client, read),
    timeZoneFor(client, asker.id, read),
    channelNameOf(client, channelId),
  ]);
  signal?.throwIfAborted();
  // All of that takes a while, in which they can have lost the channel.
  await requireReadable(client, request);

  const prompt = aboutPrompt({
    guildId,
    channelId,
    asker,
    message,
    question,
    // The first message of a thread stands in another channel, which is not the one that was checked.
    chain: chain.value.filter((one: StoredMessage): boolean => one.channelId === channelId),
    ...around.value,
    ...contents.value,
    notes: [chain, around, contents].flatMap(({ notes }: Part<unknown>): readonly string[] => notes),
    personality,
    timeZone,
    channelName: (): string => name,
    now: new Date(services.now()),
    botId: client.botId,
    botName: displayName(client.me),
  });
  // Counted here, because only the model costs anything. It asks as well whether they may still chat.
  await services.usage.begin(asker);
  return askForDigest(client, asker.id, prompt, hooks, clock);
}
