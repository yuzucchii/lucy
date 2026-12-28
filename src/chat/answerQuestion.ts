import type { UsingClient } from 'seyfert';
import type { Answer } from '../answer';
import type { ReplyAgent } from '../malachite/replyAgent';
import { Refusal } from '../refusal';
import { askAgent } from './askAgent';
import { askModel } from './askModel';
import type { ChatDependencies } from './dependencies';
import type { Invocation } from './invocation';
import { plainAnswer } from './plainAnswer';
import { answerSpoken } from './spoken';

/**
 * Says whether a Malachite agent answers a user rather than the model at the gateway. It does so for the owner and for
 * nobody else, whatever they may do.
 *
 * @param dependencies The agent, if there is one, and who the owner is.
 * @param userId Who asks.
 * @returns The agent that answers them, or undefined.
 */
export function agentFor(
  { replyAgent, access }: Pick<ChatDependencies, 'replyAgent' | 'access'>,
  userId: string,
): ReplyAgent | undefined {
  return access.isOwner(userId) ? replyAgent : undefined;
}

/**
 * Answers one question. The owner is answered by the Malachite agent when there is one. Everybody else who is allowed,
 * and without an agent the owner too, is answered with the model at the gateway, from the stored chat history and, for
 * those who may, with Malachite's tools. A question over someone's daily limit is answered with when it goes on, and
 * nothing that was spoken is listened to for it.
 *
 * @param client The connected bot.
 * @param dependencies Who writes the reply and what they are given.
 * @param invocation The question, and who is told of the answer while it is written. The model's words and what it does
 *   go to its hooks; a Malachite agent reports to `onProgress` alone, and `signal` does not end what it does.
 * @returns What to send. Once the signal has fired, that is what the model had written by then, marked as stopped.
 */
export async function answerQuestion(
  client: UsingClient,
  dependencies: ChatDependencies,
  invocation: Invocation,
): Promise<Answer> {
  try {
    await dependencies.usage.begin(invocation.asker);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return plainAnswer(error.message);
  }
  const agent = invocation.quick ? undefined : agentFor(dependencies, invocation.asker.id);
  const answer = (asked: Invocation): Promise<Answer> =>
    agent ? askAgent(client, dependencies, agent, asked) : askModel(client, dependencies, asked);
  return invocation.spoken ? answerSpoken(dependencies, invocation, answer) : answer(invocation);
}
