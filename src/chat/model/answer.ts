import type { UsingClient } from 'seyfert';
import type { Answer, AnswerHooks } from '../../answer';
import type { Context } from '../../context/buildContext';
import { callCard } from '../../discord/confirmCard';
import { renderAnswer, renderPartial, takeReactions } from '../../discord/render';
import { closeCodeBlock } from '../../discord/split';
import type { LoopTurn } from '../../malachite/toolLoop';
import { plainAnswer } from '../plainAnswer';
import { stoppedNote, unfinishedNote } from '../unfinishedNote';

/**
 * Makes the answer of what the model said, with the card of a call that waits last.
 *
 * @param client The bot's log.
 * @param turn What the model said, and how it ended.
 * @param refs The messages it can cite, by number.
 * @param canReact Whether there is a message that asked, to put reactions on.
 * @returns What to send.
 */
export function answerFrom(
  client: Pick<UsingClient, 'logger'>,
  { text, pending, unfinished, stopped }: LoopTurn,
  refs: Context['refs'],
  canReact: boolean,
): Answer {
  if (unfinished) {
    client.logger.error('The model failed after tools had run:', unfinished.error);
    return plainAnswer(unfinishedNote(unfinished));
  }
  if (stopped) {
    // It ends anywhere, so it stays as it was shown last.
    const shown = closeCodeBlock(renderPartial(text, refs).trimEnd());
    return plainAnswer([shown, stoppedNote(stopped.ran)].filter(Boolean).join('\n'));
  }
  const said = takeReactions(text);
  const reactions = canReact ? said.reactions : [];
  // Without a message to react to, an emoji that would have said it all is the text.
  const words = renderAnswer(said.text, refs) || (canReact ? '' : said.reactions.join(' '));
  const { replies } = plainAnswer(words || (pending || reactions.length ? '' : 'I have nothing to say to that.'));
  return { replies: pending ? [...replies, callCard(pending, pending.call)] : replies, reactions };
}

/**
 * Makes the hooks for the tool loop: whoever asked is told what the model writes as the answer will show it.
 *
 * @param hooks Who is told of the answer while it is written.
 * @param refs The messages the model can cite, by number.
 * @returns The hooks.
 */
export function hooksFor({ onText, onStatus, signal }: AnswerHooks, refs: Context['refs']): AnswerHooks {
  return { onText: onText && ((text: string): void => onText(renderPartial(text, refs))), onStatus, signal };
}
