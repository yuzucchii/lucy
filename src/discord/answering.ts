import { type CommandContext, type ComponentContext, MessageFlags, type UsingClient } from 'seyfert';
import type { Actor } from '../access';
import type { Answer, AnswerHooks } from '../answer';
import { failureMessage, type Invocation, isWorthAnotherTry, plainAnswer, stoppedNote } from '../chat';
import { ASK_REPLY_MINUTES } from '../config';
import type { ReplyProgress } from '../malachite/replyProgress';
import { untilStopped } from '../tools/untilStopped';
import { retryButton, stopButton } from './answerButtons';
import { type LivePost, liveReply, type LiveReplyOptions } from './liveReply';
import { type PostProgress, progressDisplay } from './progress';
import { NO_MENTIONS, type Reply } from './reply';

/** Discord shows "is typing" for ten seconds per request. */
const TYPING_REFRESH_MS = 8_000;

/** How long the bot rests before each further try to write an answer that is there and that Discord refused. */
const REST_MS = [500, 2_000] as const;

const NOTHING: Answer = { replies: [], reactions: [] };

/**
 * What the owner is told when the wait for a Malachite agent ends before its answer is there, mostly because the bot
 * itself is stopped: the agent does not end with it.
 */
const AGENT_GOES_ON =
  'I was stopped, so I can wait for the agent no longer. It goes on, and its answer will be in its room in Malachite.';

/** What is added to an answer that took longer than Discord lets the bot write it. */
const OUT_OF_TIME: Reply = {
  content: '-# Discord takes an answer here for 15 minutes only, so I stopped. Mention me instead, and I have more time.',
  allowed_mentions: NO_MENTIONS,
};

/** Where an answer is written. */
export interface AnswerPlace extends Pick<LiveReplyOptions, 'post' | 'over'> {
  /** Shows that the bot is typing. Absent where Discord shows that by itself, or where nobody else is to know. */
  typing?(): Promise<unknown>;
  /** The message that asked: it gets the reactions, and is asked again after a failure. */
  asked?: { readonly id: string; readonly channelId: string };
  /**
   * Posts what a Malachite agent does and needs while it works on the answer. Given only when such an agent answers:
   * its answer comes in one piece, and once it has the question nothing here stops it.
   */
  agent?: PostProgress;
  /**
   * Until when it can be written to, in milliseconds since 1970. The answer of a model is ended then; an agent is told
   * by whoever asks it how long it has.
   */
  until?: number;
}

/** What is told about an answer while it is written: what the model writes and does, or what a Malachite agent does. */
export type LiveHooks = AnswerHooks & Pick<Invocation, 'onProgress'>;

/** An answer that is to be given. */
export interface AnswerRequest {
  /** What it answers, for the log, such as `message 123`. */
  what: string;
  /** Whom it is for, with the roles they asked with. */
  asker: Actor;
  /** Where it is written. */
  place: AnswerPlace;
  /** Gives the answer, and tells the hooks of it meanwhile. */
  give(hooks: LiveHooks): Promise<Answer>;
}

/**
 * Makes the place of an answer that is written in messages that follow an interaction, as private as asked for. To be
 * made as soon as the interaction comes: Discord takes messages for it for 15 minutes from then on.
 *
 * @param ctx The command or the pressed button.
 * @param isPrivate Whether only the person sees the messages.
 * @returns The place.
 */
export function followupPlace(
  ctx: Pick<CommandContext, 'followup'> | Pick<ComponentContext<'Button'>, 'followup'>,
  isPrivate: boolean,
): AnswerPlace {
  return {
    until: Date.now() + ASK_REPLY_MINUTES * 60_000,
    post: async (reply: Reply, index: number): Promise<LivePost> => {
      const silent = index > 0 ? MessageFlags.SuppressNotifications : undefined;
      const posted = await ctx.followup({ ...reply, flags: isPrivate ? MessageFlags.Ephemeral : silent });
      return { edit: (next: Reply) => posted.edit({ ...next }), remove: () => posted.delete() };
    },
  };
}

/** Shows at once and from then on that the bot is typing, until it is told to stop. */
function keepTyping(type: () => void): () => void {
  type();
  const timer = setInterval(type, TYPING_REFRESH_MS);
  return (): void => clearInterval(timer);
}

/**
 * Shows an answer where it was asked for: it grows while it is written, whoever it is for can stop it, and a failure
 * is said in its place. Whoever may no longer chat gets nothing more, and what they were shown is taken away.
 *
 * @param client The connected bot.
 * @param request What is answered, whom it is for, where it is written and what gives it.
 * @returns Once the last of it is written. Failures are told in Discord and logged, never thrown.
 */
export async function showAnswer(client: UsingClient, request: AnswerRequest): Promise<void> {
  const { what, asker, place, give } = request;
  const { services, logger } = client;
  const { id, signal, end } = services.running.begin(asker.id);

  /** Whether the asker may see more. When they may not, nothing goes on at the owner's cost that nobody will see. */
  const isHeard = (): boolean => {
    if (services.access.can(asker, 'chat')) return true;
    services.running.stop(id, asker.id);
    return false;
  };
  const failed = (error: unknown): void => logger.warn(`Discord refused a part of the answer to ${what}:`, error);

  const stopTyping = keepTyping((): void => {
    if (!place.typing || !isHeard()) return;
    place.typing().catch((error: unknown): void => logger.debug('Could not show typing:', error));
  });
  let isLate = false;
  const deadline =
    place.until === undefined || place.agent
      ? undefined
      : setTimeout((): void => {
          isLate = true;
          services.running.stop(id, asker.id);
        }, place.until - Date.now());

  const live = liveReply({
    post: place.post,
    over: place.over,
    controls: stopButton(id),
    mayWrite: isHeard,
    begun: stopTyping,
    failed,
  });

  /** Whether a Malachite agent was given what is asked. */
  let agentHasIt = false;

  /** Waits for a Malachite agent, but no longer than the bot runs, and shows what it does meanwhile. */
  const fromAgent = async (post: PostProgress): Promise<Answer> => {
    const progress = progressDisplay(post, failed, services.replyAgent?.firstStatusMs);
    // What the bot does before the agent has the question is told in a silent message that goes again: the answer is to
    // be a new one, which notifies. Until then this can be stopped like any other answer.
    const before = liveReply({
      post: (reply: Reply, _: number, nonce?: string) => place.post(reply, 1, nonce),
      controls: stopButton(id),
      mayWrite: isHeard,
      failed,
    });
    const onProgress = (done: ReplyProgress): void => {
      if (!agentHasIt) before.discard().catch(failed);
      agentHasIt = true;
      progress.show(done);
    };
    try {
      return await untilStopped(give({ onStatus: before.status, onProgress, signal }), signal);
    } finally {
      await before.discard().catch(failed);
      await progress.close();
    }
  };

  /** The answer, or what to say in its place. */
  const outcome = async (): Promise<Answer> => {
    // The bot is about to end. Nothing is asked or counted any more, and whoever waited knows to ask again.
    if (signal.aborted) return plainAnswer(stoppedNote([]));
    try {
      if (place.agent) return await fromAgent(place.agent);
      return await give({ onText: live.text, onStatus: live.status, signal });
    } catch (error) {
      if (signal.aborted) {
        logger.debug(`The answer to ${what} was stopped:`, error);
        return plainAnswer(agentHasIt ? AGENT_GOES_ON : stoppedNote([]));
      }
      logger.error(`Could not answer ${what}:`, error);
      const content = failureMessage(error, services.access.isOwner(asker.id));
      const components = place.asked && isWorthAnotherTry(error) ? retryButton(place.asked.id) : undefined;
      return { replies: [{ content, components, allowed_mentions: NO_MENTIONS }], reactions: [] };
    }
  };

  /** Puts reactions on the message that asked, and gives back those it could not. */
  const react = async (reactions: readonly string[]): Promise<string[]> => {
    if (!place.asked) return [...reactions];
    const refused: string[] = [];
    for (const emoji of reactions) {
      if (!isHeard()) break;
      try {
        await client.reactions.add(place.asked.id, place.asked.channelId, emoji);
      } catch (error) {
        failed(error);
        refused.push(emoji);
      }
    }
    return refused;
  };

  /** Writes the final messages. An answer that is there is not lost because Discord refused one request. */
  const finish = async (replies: readonly Reply[]): Promise<void> => {
    for (const rest of REST_MS) {
      try {
        return await live.finish(replies);
      } catch (error) {
        failed(error);
        await new Promise<void>((resolve: () => void): void => void setTimeout(resolve, rest));
      }
    }
    try {
      await live.finish(replies);
    } catch (error) {
      logger.error(`The answer to ${what} is there, but Discord does not take it:`, error);
    }
  };

  try {
    const { replies, reactions } = isHeard() ? await outcome() : NOTHING;
    stopTyping();
    if (replies.length) {
      await finish(isLate ? [...replies, OUT_OF_TIME] : replies);
      await react(reactions);
    } else {
      // A reaction that was the whole answer and could not be given is said instead.
      await finish(plainAnswer((await react(reactions)).join(' ')).replies);
    }
  } finally {
    stopTyping();
    clearTimeout(deadline);
    end();
  }
}
