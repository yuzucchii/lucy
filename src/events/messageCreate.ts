import { createEvent, type ResolveEventParams, type UsingClient } from 'seyfert';
import { answerQuestion, failureMessage } from '../chat';
import { rememberChannel } from '../discord/channels';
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
    });
  } catch (error) {
    client.logger.error(`Could not answer message ${message.id}:`, error);
    answered = [{ content: failureMessage(error), allowed_mentions: NO_MENTIONS }];
  } finally {
    clearInterval(timer);
  }

  const [first, ...rest] = answered;
  // `false`: still send the answer if the question was deleted meanwhile.
  await message.reply({ ...first, allowed_mentions: { ...NO_MENTIONS, replied_user: true } }, false);
  for (const reply of rest) await client.messages.write(channelId, reply);
}

/** Stores every message, answers those of allowed users addressed to the bot, and notes details about people. */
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

    // From anyone else it is context and nothing more.
    if (addressesBot(message, botId) && services.access.has(message.author.id, 'member')) {
      await answer(client, message, guildId);
    }
    // After the answer, so that nobody waits for the notes.
    if (stored) await services.learner.seen(stored);
  },
});
