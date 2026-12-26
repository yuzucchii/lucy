import { createEvent, MessageFlags, MessageType, type ResolveEventParams, type UsingClient } from 'seyfert';
import { agentFor, answerQuestion, failureMessage } from '../chat';
import { rememberChannel } from '../discord/channels';
import { explain } from '../discord/explain';
import { type Posted, progressDisplay } from '../discord/progress';
import { addressesBot, displayName, questionText, toStoredMessage } from '../discord/record';
import { NO_MENTIONS, type Reply } from '../discord/reply';
import type { Person } from '../profiles/notes';

/** Discord shows "is typing" for ten seconds per request. */
const TYPING_REFRESH_MS = 8_000;

type Message = ResolveEventParams<'messageCreate'>[0];

/** Answers a message addressed to the bot, showing that it is typing meanwhile. */
async function answer(client: UsingClient, message: Message, guildId: string): Promise<void> {
  const { services, botId } = client;
  const { channelId } = message;
  const typing = (): Promise<void> =>
    client.channels
      .typing(channelId)
      .catch((error: unknown): void => client.logger.debug('Could not show typing:', error));
  void typing();
  const timer = setInterval(typing, TYPING_REFRESH_MS);
  const progress = progressDisplay(
    async (reply: Reply, ping: boolean): Promise<Posted> => {
      const posted = await message.reply(
        {
          ...reply,
          allowed_mentions: ping ? { ...NO_MENTIONS, replied_user: true } : reply.allowed_mentions,
          // The status is there to be looked at, not to make a phone buzz.
          flags: ping ? undefined : MessageFlags.SuppressNotifications,
        },
        false,
      );
      return { edit: (next: Reply) => posted.edit(next) };
    },
    (error: unknown): void => client.logger.warn(`Could not show progress on message ${message.id}:`, error),
  );
  let answered: Reply[];
  try {
    answered = await answerQuestion(client, services, {
      guildId,
      channelId,
      asker: { id: message.author.id, name: displayName(message.author), roleIds: message.member?.roles.keys ?? [] },
      question: questionText(message, botId),
      messageId: message.id,
      replyToId: message.referencedMessage?.id,
      mentioned: message.mentions.users.flatMap((user: Message['mentions']['users'][number]): Person | Person[] => {
        const person = 'user' in user ? user.user : user;
        return person.id === botId ? [] : { id: person.id, name: displayName(person) };
      }),
      onProgress: progress.show,
    });
  } catch (error) {
    client.logger.error(`Could not answer message ${message.id}:`, error);
    answered = [{ content: failureMessage(error), allowed_mentions: NO_MENTIONS }];
  } finally {
    clearInterval(timer);
    await progress.close();
  }

  const [first, ...rest] = answered;
  // `false`: still send the answer if the question was deleted meanwhile.
  await message.reply({ ...first, allowed_mentions: { ...NO_MENTIONS, replied_user: true } }, false);
  for (const reply of rest) await client.messages.write(channelId, reply);
}

/** Says something to the writer of a message, pinging nobody. */
async function tellWriter(message: Message, content: string): Promise<void> {
  await message.reply({ content, allowed_mentions: NO_MENTIONS }, false);
}

/** Whether somebody wrote this message: it is not a note that somebody pinned one or the like. */
function isWritten({ type }: Message): boolean {
  return type === MessageType.Default || type === MessageType.Reply;
}

/** Passes what the owner or an admin wrote in an agent's channel on to the agent, as written. */
async function passOn(client: UsingClient, message: Message, agent: string): Promise<void> {
  if (!isWritten(message)) return;
  const { channelId, content } = message;
  if (!content.trim()) {
    await tellWriter(message, `Only text is passed on to @${agent}, and that message has none.`);
    return;
  }
  try {
    const answered = await client.services.agentChannels.forward(message.author.id, channelId, agent, content);
    if (answered) {
      await client.channels
        .typing(channelId)
        .catch((error: unknown): void => client.logger.debug('Could not show typing:', error));
    } else {
      await tellWriter(
        message,
        `@${agent} has your message, but others than the owner and admins can see this channel, so its replies are held back. Run /spawned once that is put right.`,
      );
    }
  } catch (error) {
    await tellWriter(message, explain(client.logger, error));
  }
}

/** Answers a message of the lucy channel in its turn, if its writer may use the bot by then. */
async function answerInTurn(client: UsingClient, message: Message, guildId: string): Promise<void> {
  const { lucy, access } = client.services;
  // A Malachite agent may take hours. What it answers waits apart, so that nobody else waits for it.
  const turn = agentFor(client.services, message.author.id) ? `${message.channelId} agent` : message.channelId;
  await lucy.oneAtATime(turn, async (): Promise<void> => {
    if (access.has(message.author.id, 'member')) await answer(client, message, guildId);
  });
}

/** Marks a message with an hourglass while it waits for a Malachite agent to be done with an earlier one. */
async function markedWhileQueued(client: UsingClient, message: Message, answering: () => Promise<void>): Promise<void> {
  const { services, logger, reactions } = client;
  if (!agentFor(services, message.author.id)?.busy) return answering();
  const failed = (error: unknown): void => logger.debug('Could not mark a waiting message:', error);
  await message.react('⏳').catch(failed);
  try {
    await answering();
  } finally {
    await reactions.delete(message.id, message.channelId, '⏳').catch(failed);
  }
}

/**
 * Stores every message, answers those of allowed users that are addressed to the bot or written in the lucy channel,
 * passes those of the owner and admins in an agent's channel on to the agent, and notes details about people.
 */
export default createEvent({
  data: { name: 'messageCreate' },
  /**
   * @param params The message and the bot.
   * @returns Once it is stored and, if asked for, answered.
   */
  async run(...[message, client]: ResolveEventParams<'messageCreate'>): Promise<void> {
    const { guildId, channelId } = message;
    if (!guildId) return;
    const { services, botId } = client;

    const stored = toStoredMessage(message, guildId, botId);
    if (stored) {
      await rememberChannel(client, services.store, guildId, channelId);
      await services.store.upsert([stored]);
    }
    await services.history.seen(channelId, message.id);
    if (message.author.bot || message.webhookId) return;

    const agent = await services.agentChannels.agentOf(channelId);
    // From anyone else it is context and nothing more.
    if (agent !== undefined && services.gate.mayGiveWork(message.author.id)) {
      await passOn(client, message, agent);
    } else if (await services.lucy.isLucy(channelId)) {
      if (isWritten(message)) {
        await markedWhileQueued(client, message, () => answerInTurn(client, message, guildId));
      }
    } else if (addressesBot(message, botId) && services.access.has(message.author.id, 'member')) {
      await markedWhileQueued(client, message, () => answer(client, message, guildId));
    }
    // After the answer, so that nobody waits for the notes.
    if (stored) await services.learner?.seen(stored);
  },
});
