import type { UsingClient } from 'seyfert';
import type { Answer, AnswerHooks } from '../answer';
import type { AnswerClock } from '../chat/model/clock';
import { plainAnswer } from '../chat/plainAnswer';
import { stoppedNote } from '../chat/unfinishedNote';
import type { Context } from '../context/buildContext';
import { renderAnswer, renderPartial, takeReactions } from '../discord/render';
import { closeCodeBlock } from '../discord/split';
import { type ModelReply, StoppedError, type TextMessage } from '../llm/gateway';

/** What the model is asked, and how what it says is shown. */
export interface DigestQuestion {
  /** The prompt. */
  readonly messages: readonly TextMessage[];
  /** The messages it can cite, by number. Without them its text is shown exactly as it wrote it. */
  readonly refs?: Context['refs'];
  /** What the app itself says above the answer. */
  readonly head?: string;
}

/** What the model wrote, whole or up to where it was stopped. */
type Written = { text: string; usage?: ModelReply['usage']; stopped?: { ran: [] } };

/**
 * Asks the model at the gateway, without any tool, and books what it takes to whoever the answer is for.
 *
 * @param client The connected bot.
 * @param userId Whom the answer is for.
 * @param question The prompt.
 * @param hooks Who is told of the answer while it is written.
 * @param clock Takes the time of the answer.
 * @returns What to send. Once the signal has fired, that is what was written by then. Rejects when the model fails.
 */
export async function askForDigest(
  client: UsingClient,
  userId: string,
  { messages, refs, head }: DigestQuestion,
  hooks: AnswerHooks,
  clock: AnswerClock,
): Promise<Answer> {
  const { usage, model } = client.services;
  clock.gathered();
  const { onText, signal } = clock.listen(hooks);
  const underHead = (text: string): string => (text ? [head, text].filter(Boolean).join('\n') : '');
  const partly = (text: string): string => (refs ? renderPartial(text, refs) : text);

  const write = async (): Promise<Written> => {
    try {
      const reply = await usage.meter(userId, model.complete)([...messages], {
        onText: onText && ((text: string): void => onText(underHead(partly(text)))),
        signal,
      });
      return { text: reply.content, usage: reply.usage };
    } catch (error) {
      if (!(error instanceof StoppedError)) throw error;
      return { text: error.text, stopped: { ran: [] } };
    }
  };
  const written = await write();
  clock.done(written);
  if (written.stopped) {
    // It ends anywhere, so it stays as it was shown last.
    const shown = underHead(closeCodeBlock(partly(written.text).trimEnd()));
    return plainAnswer([shown, stoppedNote([])].filter(Boolean).join('\n'));
  }
  // There is no message of theirs to react to, so a reaction would be lost.
  const text = refs ? renderAnswer(takeReactions(written.text).text, refs) : written.text;
  return plainAnswer(underHead(text) || 'My model had nothing to say to that. Try again in a moment.');
}
