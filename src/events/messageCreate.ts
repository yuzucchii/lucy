import { createEvent, MessageFlags, MessageType, type ResolveEventParams, type UsingClient } from 'seyfert';
import type { Actor } from '../access';
import { agentFor, answerQuestion } from '../chat';
import { actorOf } from '../discord/actor';
import { type AnswerPlace, type LiveHooks, showAnswer } from '../discord/answering';
import { rememberChannel } from '../discord/channels';
import { whereToAsk } from '../discord/directMessage';
import { explain } from '../discord/explain';
import type { LivePost, NewPost } from '../discord/liveReply';
import { addressesBot, displayName, toStoredMessage } from '../discord/record';
import { NO_MENTIONS, type Reply } from '../discord/reply';
import { answerTogether, type Asked, type AskedInTurn, markWaiting, questionOf } from '../lucy';

type Message = ResolveEventParams<'messageCreate'>[0];

/** Of all people, whoever wrote the message that is replied to may be notified. */
const ONLY_ASKER = { ...NO_MENTIONS, replied_user: true };

/** What stands in place of an earlier failure until the answer comes. */
const TRYING_AGAIN: Reply = { content: '-# Trying again…', components: [], allowed_mentions: NO_MENTIONS };

/**
 * Makes a message of the bot that replies to someone one that an answer can be written over. An edit notifies nobody,
 * but one without the mention would take away that Discord marks the message for them.
 *
 * @param message The message of the bot.
 * @returns How to change it and take it away.
 */
export function replyInPlace(message: Pick<Message, 'edit' | 'delete'>): LivePost {
  return {
    edit: (next: Reply) => message.edit({ ...next, allowed_mentions: ONLY_ASKER }),
    remove: () => message.delete(),
  };
}

/** Has Discord make one message of all requests with the same nonce. */
interface Once {
  /** What names the message, in 25 characters at most. */
  readonly nonce: string;
  /** Without it Discord only repeats the nonce. */
  readonly enforce_nonce: true;
}

/** Adds to a message just posted what is in it, which Discord says as well. */
function withContents(post: LivePost, { content, components, attachments }: Message): NewPost {
  return { ...post, holds: { content, buttons: components.length > 0, files: attachments.length > 0 } };
}

/** Where the answer to a message is written: in a reply that notifies its writer, and in silent messages after it. */
function placeFor(client: UsingClient, message: Message, over: LivePost | undefined): AnswerPlace {
  const { id, channelId } = message;
  // `false`: still send the answer if the question was deleted meanwhile.
  const reply = (body: Reply & Partial<Once>, flags?: MessageFlags): ReturnType<Message['reply']> =>
    message.reply({ ...body, flags, allowed_mentions: flags ? NO_MENTIONS : ONLY_ASKER }, false);
  return {
    over,
    asked: { id, channelId },
    typing: () => client.channels.typing(channelId),
    post: async (body: Reply, index: number, nonce?: string): Promise<NewPost> => {
      const once: Reply & Partial<Once> = nonce === undefined ? body : { ...body, nonce, enforce_nonce: true };
      if (index === 0) {
        const posted = await reply(once);
        return withContents(replyInPlace(posted), posted);
      }
      const posted = await client.messages.write(channelId, { ...once, flags: MessageFlags.SuppressNotifications });
      return withContents({ edit: (next: Reply) => posted.edit({ ...next }), remove: () => posted.delete() }, posted);
    },
    agent: agentFor(client.services, message.author.id) && ((body: Reply, ping: boolean) =>
      // What it does is there to be looked at, not to make a phone buzz.
      reply(body, ping ? undefined : MessageFlags.SuppressNotifications)),
  };
}

/** Answers what is asked, as a reply to its last message. Whoever may not chat by then gets nothing. */
async function answer(client: UsingClient, { messages, guildId, actor, over }: Asked): Promise<void> {
  const { botId, services } = client;
  const message = messages[messages.length - 1];
  const { id, channelId, author } = message;
  services.lucy.joined.add(messages.map((one: Message): string => one.id));
  await showAnswer(client, {
    what: `message ${id}`,
    asker: actor,
    place: placeFor(client, message, over),
    give: (hooks: LiveHooks) =>
      answerQuestion(client, services, {
        ...hooks,
        ...questionOf(messages, botId),
        guildId,
        channelId,
        asker: { ...actor, name: displayName(author) },
        messageId: id,
      }),
  });
}

/** Says something to the writer of a message, pinging nobody. */
async function tellWriter(message: Message, content: string): Promise<void> {
  await message.reply({ content, allowed_mentions: NO_MENTIONS }, false);
}

/** Whether somebody wrote this message: it is not a note that somebody pinned one or the like. */
function isWritten({ type }: Message): boolean {
  return type === MessageType.Default || type === MessageType.Reply;
}

/** Tells somebody who writes to the bot directly where to ask. Nothing of it is stored, and no model is asked. */
async function answerDirect(client: UsingClient, message: Message): Promise<void> {
  if (message.author.bot || !isWritten(message)) return;
  const told = await whereToAsk(client, message.author.id);
  if (told !== undefined) await tellWriter(message, told);
}

/** Passes what someone who may give agents work wrote in an agent's channel on to the agent, as written. */
async function passOn(client: UsingClient, message: Message, actor: Actor, agent: string): Promise<void> {
  if (!isWritten(message)) return;
  const { channelId, content } = message;
  if (!content.trim()) {
    await tellWriter(message, `Only text is passed on to @${agent}, and that message has none.`);
    return;
  }
  let problem: string | undefined;
  try {
    const answered = await client.services.agentChannels.forward(actor.id, channelId, agent, content);
    if (!answered) {
      problem = `@${agent} has your message, but people who may not see what agents do can see this channel, so its replies are held back. Run /spawned once that is put right.`;
    }
  } catch (error) {
    problem = explain(client.logger, error);
  }
  // It waits behind earlier messages. Who may no longer use the bot by now is told nothing, as anywhere else.
  if (!client.services.access.can(actor, 'chat')) return;
  if (problem !== undefined) return tellWriter(message, problem);
  await client.channels
    .typing(channelId)
    .catch((error: unknown): void => client.logger.debug('Could not show typing:', error));
}

/**
 * Answers messages if they ask the bot something: they mention it, reply to it, or are written in the lucy channel.
 * There each person is answered one question at a time, and what they write meanwhile waits, marked with an hourglass,
 * to be answered as one question; only a Malachite agent gets each message by itself. Whoever may no longer chat when
 * they are answered gets nothing.
 *
 * @param client The connected bot.
 * @param asked The messages, who wrote them, and what the bot said to them before.
 * @returns Whether the last message asks the bot something, once it is answered. Otherwise nothing was done.
 */
export async function answerIfAsked(client: UsingClient, asked: Asked): Promise<boolean> {
  const { services, botId } = client;
  const { messages, actor, over } = asked;
  const message = messages[messages.length - 1];
  const { channelId } = message;
  const inLucy = await services.lucy.isLucy(channelId);
  if (inLucy ? !isWritten(message) : !addressesBot(message, botId)) return false;
  // Before anything can be seen of it: a mark on the message is a response as well.
  if (!services.access.can(actor, 'chat')) return true;

  const agent = agentFor(services, actor.id);
  // What an agent answers is a message of its own, which notifies: hours may have passed by then.
  if (over) await (agent ? over.remove() : over.edit(TRYING_AGAIN));
  const question: Asked = { ...asked, over: agent ? undefined : over };
  const { turns } = services.lucy;
  const who = `${channelId} ${actor.id}`;
  const waited = inLucy && turns.isTaken(who);
  const unmark = waited || agent?.busy ? markWaiting(client, message) : undefined;
  try {
    if (inLucy) {
      await turns.take({
        who,
        // When the turn comes, an agent can still be busy with a message from elsewhere: then the mark stays.
        item: { asked: question, waited, unmark: agent ? undefined : unmark },
        // What is tried again is answered in its old place, so it cannot be answered with what was written since.
        alone: agent !== undefined || over !== undefined,
        deal: (items: readonly AskedInTurn[]) =>
          answerTogether(client, items, (together: Asked) => answer(client, together)),
      });
    } else {
      await answer(client, question);
    }
  } finally {
    await unmark?.();
  }
  return true;
}

/**
 * Stores every message in a server, answers those of allowed users that are addressed to the bot or written in the lucy
 * channel, passes those of people who may give agents work in an agent's channel on to the agent, and notes details
 * about people. Whoever writes to the bot directly is told where to ask.
 */
export default createEvent({
  data: { name: 'messageCreate' },
  /**
   * @param params The message and the bot.
   * @returns Once it is stored and, if asked for, answered.
   */
  async run(...[message, client]: ResolveEventParams<'messageCreate'>): Promise<void> {
    const { guildId, channelId } = message;
    if (!guildId) return answerDirect(client, message);
    const { services, botId } = client;

    const stored = toStoredMessage(message, guildId, botId);
    if (stored) {
      await rememberChannel(client, services.store, guildId, channelId);
      await services.store.upsert([stored]);
    }
    await services.history.seen(channelId, message.id);
    if (message.author.bot || message.webhookId) return;

    // With the roles the message carries, also when its turn comes later.
    const actor = actorOf(message);
    const agent = await services.agentChannels.agentOf(channelId);
    // From anyone else it is context and nothing more.
    if (agent !== undefined && services.gate.mayGiveWork(actor.id)) {
      await passOn(client, message, actor, agent);
    } else {
      await answerIfAsked(client, { messages: [message], guildId, actor });
    }
    // After the answer, so that nobody waits for the notes.
    if (stored) await services.learner?.seen(stored);
  },
});
