import type { UsingClient } from 'seyfert';
import type { Answer, AnswerHooks } from '../answer';
import { AnswerClock } from '../chat/model/clock';
import { fenced } from '../context/prompt/material';
import { Refusal } from '../refusal';
import type { StoredMessage } from '../storage/messageStore';
import { untilStopped } from '../tools/untilStopped';
import { askForDigest } from './ask';
import { requireReadable } from './channels';
import { translationInstructions } from './instructions';
import type { TargetLanguages } from './languages';
import type { DigestRequest } from './request';

/**
 * Translates a message for someone. The answer is the translation alone, as the model wrote it: marks such as `[[4]]`
 * are text of the message here, and stand for nothing.
 *
 * @param client The connected bot.
 * @param request Who asks, and in the channel of the message.
 * @param message The message; absent when there is nothing to read in it.
 * @param languages The languages to translate into.
 * @param hooks Who is told of the answer while it is written.
 * @returns What to send. Rejects with a refusal when they cannot read the message, when it has no text, or when their
 *   daily limit is used up.
 */
export async function translateMessage(
  client: UsingClient,
  request: DigestRequest,
  message: StoredMessage | undefined,
  { target, otherwise }: TargetLanguages,
  hooks: AnswerHooks,
): Promise<Answer> {
  const { services } = client;
  const { asker } = request;
  const clock = new AnswerClock(client, services, asker.id);
  await untilStopped(requireReadable(client, request), hooks.signal);
  const text = [message?.content, message?.extraText].filter(Boolean).join('\n');
  if (!text.trim()) throw new Refusal('There is no text to translate in that message.');
  await services.usage.begin(asker);
  const messages = [
    { role: 'system', content: translationInstructions(target, otherwise) },
    { role: 'user', content: fenced(text) },
  ] as const;
  return askForDigest(client, asker.id, { messages }, hooks, clock);
}
