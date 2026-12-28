import type { UsingClient } from 'seyfert';
import type { Answer } from '../answer';
import { LIMITS } from '../config';
import { agentMessage } from '../context/agentMessage';
import { closeCodeBlock } from '../discord/split';
import { StoppedError } from '../llm/errors';
import type { ReplyAgent } from '../malachite/replyAgent';
import { Refusal } from '../refusal';
import type { StoredMessage } from '../storage/messageStore';
import type { ChatDependencies } from './dependencies';
import type { Invocation } from './invocation';
import { personalityOf } from './personalityOf';
import { plainAnswer } from './plainAnswer';

/** A message as background for the agent: cut when it is long. */
function background({ content }: StoredMessage): string {
  const max = LIMITS.agentContextChars;
  return content.length > max ? `${content.slice(0, max).toWellFormed()}…` : content;
}

/** What the agent had written when the owner stopped it, marked as stopped. */
function stoppedAnswer(client: Pick<UsingClient, 'logger'>, { text, cause }: StoppedError): Answer {
  if (cause !== undefined) client.logger.error('Could not read what the stopped agent had written:', cause);
  const note =
    cause === undefined
      ? '-# Stopped.'
      : '-# Stopped. I could not read what your agent had written by then: look in its room in Malachite.';
  return plainAnswer([closeCodeBlock(text), note].filter(Boolean).join('\n'));
}

/**
 * Hands the owner's question to the Malachite agent and gives back what it answered. Of the chat history it is given
 * only the owner's own words, and of files only the owner's own, sent with the question or with the message it replies
 * to: the agent acts on what it reads, and nobody else may steer it.
 *
 * @param client The bot's log.
 * @param dependencies The stored messages, the personality and the channel that needs no mention.
 * @param agent The agent.
 * @param invocation The owner's question.
 * @returns What the agent answered, or had written when the owner stopped it, or why no answer came. Once the signal of
 *   the invocation has fired, it says that the bot was stopped; the agent goes on working.
 */
export async function askAgent(
  client: Pick<UsingClient, 'logger'>,
  { store, soul, lucy }: Pick<ChatDependencies, 'store' | 'soul' | 'lucy'>,
  agent: ReplyAgent,
  invocation: Invocation,
): Promise<Answer> {
  const { guildId, channelId, asker, question, messageId, replyToId } = invocation;
  const { files = [], repliedFiles = [], deep, onProgress, withinMinutes, signal } = invocation;
  const isOwn = (message: StoredMessage | undefined): message is StoredMessage =>
    message !== undefined && message.guildId === guildId && message.authorId === asker.id;
  try {
    const replied = replyToId ? await store.get(replyToId) : undefined;
    const replyTo = isOwn(replied) ? replied : undefined;
    const ownFiles = replyTo ? [...files, ...repliedFiles] : files;
    if (!question && !ownFiles.length) {
      throw new Refusal('I found no text and no file in that message, so your agent did not get it. Write it a line.');
    }
    // In the lucy channel the agent has been sent all the owner wrote, and elsewhere what addressed the bot.
    const unsent = (await lucy.isLucy(channelId))
      ? []
      : (await store.recent(channelId, LIMITS.recentMessages))
          .filter(isOwn)
          .filter((m: StoredMessage): boolean => m.content !== '' && !m.botExchange)
          .filter((m: StoredMessage): boolean => m.id !== messageId && m.id !== replyTo?.id)
          .slice(-LIMITS.agentContextMessages);
    const answer = await agent.ask(
      asker.id,
      agentMessage({
        personality: await personalityOf(client, soul),
        earlier: unsent.map(background),
        replyTo: replyTo?.content ? background(replyTo) : undefined,
        question,
        files: ownFiles,
        deep,
      }),
      { onProgress, withinMinutes, signal },
    );
    return plainAnswer(answer);
  } catch (error) {
    if (error instanceof StoppedError) return stoppedAnswer(client, error);
    if (!(error instanceof Refusal)) throw error;
    client.logger.error('No reply came from the agent:', error);
    return plainAnswer(error.message);
  }
}
