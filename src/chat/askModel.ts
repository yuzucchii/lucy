import type { UsingClient } from 'seyfert';
import type { Answer } from '../answer';
import type { ChatDependencies } from './dependencies';
import type { Invocation } from './invocation';
import { AnswerClock, askWith, gather, withNames } from './model';

/**
 * Answers with the model at the gateway, from the stored chat history and, for those who may, with Malachite's tools.
 *
 * @param client The connected bot.
 * @param dependencies What the model is asked with and given.
 * @param invocation The question, and who is told of the answer while it is written.
 * @returns What to send. Once the signal has fired, that is what was written by then.
 */
export async function askModel(
  client: UsingClient,
  dependencies: ChatDependencies,
  invocation: Invocation,
): Promise<Answer> {
  const clock = new AnswerClock(client, dependencies, invocation.asker.id);
  const asked: Invocation = { ...invocation, question: withNames(invocation) };
  const material = await gather(client, dependencies, asked);
  return askWith(client, dependencies, asked, material, clock);
}
