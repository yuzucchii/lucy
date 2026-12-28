import type { ResolveEventParams, UsingClient } from 'seyfert';
import type { Actor } from '../access';
import { actorIn } from '../discord/actor';
import type { LivePost } from '../discord/liveReply';
import { toStoredMessage } from '../discord/record';

type Message = ResolveEventParams<'messageCreate'>[0];

/** What stands on a message while it waits. */
const HOURGLASS = '⏳';

/** Something that somebody asks the bot in messages. */
export interface Asked {
  /** The messages, oldest first: several when they are answered as one question. The answer is a reply to the last. */
  readonly messages: readonly Message[];
  /** Their server, given apart because a message that was fetched does not carry it. */
  readonly guildId: string;
  /** Who wrote them, with the roles that count for the answer. */
  readonly actor: Actor;
  /** What the bot said before, when it is tried again: the answer takes its place. */
  readonly over?: LivePost;
}

/** Something asked in the lucy channel, as it stands in line there. */
export interface AskedInTurn {
  /** What is asked. */
  readonly asked: Asked;
  /** Whether it had to wait, so that much can have changed since it was written. */
  readonly waited: boolean;
  /** Takes the mark of a waiting message away as soon as its turn comes; absent when there is none to be taken then. */
  readonly unmark?: () => Promise<void>;
}

/**
 * Marks a message with an hourglass, because it waits.
 *
 * @param client The connected bot.
 * @param message The message.
 * @returns What takes the mark away once Discord has put it there. It does so once, however often it is called, and
 *   never fails: nothing depends on the mark.
 */
export function markWaiting({ reactions, logger }: UsingClient, { id, channelId }: Message): () => Promise<void> {
  const failed = (error: unknown): void => logger.debug('Could not mark a waiting message:', error);
  const marked = reactions.add(id, channelId, HOURGLASS).catch(failed);
  let gone: Promise<void> | undefined;
  return (): Promise<void> => {
    gone ??= marked.then(() => reactions.delete(id, channelId, HOURGLASS)).catch(failed);
    return gone;
  };
}

/** Whether a message was deleted. One with nothing to read is never stored, so of that one it is not known. */
async function isDeleted({ services, botId }: UsingClient, message: Message, guildId: string): Promise<boolean> {
  if (!toStoredMessage(message, guildId, botId)) return false;
  return (await services.store.get(message.id)) === undefined;
}

/**
 * Who asked, with the roles they have by now; nobody when they have left the server. When Discord does not say, the
 * roles count that they asked with: they were allowed to then, and their question must not be lost to a hiccup.
 */
async function askerNow({ members, logger }: UsingClient, { guildId, actor }: Asked): Promise<Actor | undefined> {
  try {
    return await actorIn({ members }, guildId, actor.id);
  } catch (error) {
    logger.warn(`Could not look up which roles Discord user ${actor.id} has by now:`, error);
    return actor;
  }
}

/** What is still to be answered of something that waited; nothing when all of it is deleted or its writer shut out. */
async function leftOf(client: UsingClient, { asked, waited }: AskedInTurn): Promise<Asked | undefined> {
  if (!waited) return asked;
  const { messages, guildId, over } = asked;
  const [actor, ...deleted] = await Promise.all([
    askerNow(client, asked),
    ...messages.map((message: Message) => isDeleted(client, message, guildId)),
  ]);
  const left = messages.filter((_: Message, index: number): boolean => !deleted[index]);
  // Asked last: the list may have changed while Discord was asked.
  if (left.length && actor && client.services.access.can(actor, 'chat')) return { ...asked, actor, messages: left };
  await over
    ?.remove()
    .catch((error: unknown): void => client.logger.debug('Could not take away what is not tried again:', error));
  return undefined;
}

/**
 * Answers what has its turn in the lucy channel, as one question and as a reply to the last message of it. Messages
 * that were deleted while they waited are left out, and so are those of someone who may no longer chat.
 *
 * @param client The connected bot.
 * @param items What was asked, oldest first, all of it by the same person.
 * @param answer Answers a question.
 * @returns Once it is answered and no message is marked any more.
 */
export async function answerTogether(
  client: UsingClient,
  items: readonly AskedInTurn[],
  answer: (asked: Asked) => Promise<void>,
): Promise<void> {
  // When the bot ends, it waits for this from now on, and not only once it is known what there is to answer.
  const { end } = client.services.running.begin(items[0].asked.actor.id);
  try {
    const unmarked = Promise.all(items.map(({ unmark }: AskedInTurn) => unmark?.()));
    const left = (await Promise.all(items.map((item: AskedInTurn) => leftOf(client, item)))).filter(
      (asked: Asked | undefined): asked is Asked => asked !== undefined,
    );
    const last = left.at(-1);
    if (last) await answer({ ...last, messages: left.flatMap(({ messages }: Asked): readonly Message[] => messages) });
    await unmarked;
  } finally {
    end();
  }
}
