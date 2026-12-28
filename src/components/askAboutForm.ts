import { Middlewares, ModalCommand, type ModalContext } from 'seyfert';
import { z } from 'zod';
import type { AnswerHooks } from '../answer';
import {
  ABOUT_FORM,
  ABOUT_QUESTION_MAX,
  answerAlone,
  askAboutMessage,
  type DigestRequest,
  QUESTION_FIELD,
  readAboutForm,
} from '../digest';
import { Refusal } from '../refusal';

/** Discord leaves out a field in which nothing was written. */
const questionSchema = z.string().max(ABOUT_QUESTION_MAX).default('');

@Middlewares(['needsChat'])
/** Answers the question about a message that was asked in the form of `Ask about this`. */
export default class AskAboutForm extends ModalCommand {
  /** Which submitted forms come here. */
  override customId = ABOUT_FORM;

  /**
   * @param ctx The sent form.
   * @returns Once it is answered.
   */
  async run(ctx: ModalContext): Promise<void> {
    await answerAlone(ctx, 'Ask about this', (request: DigestRequest, hooks: AnswerHooks) => {
      const messageId = readAboutForm(ctx.customId);
      const { success, data } = questionSchema.safeParse(ctx.getInputValue(QUESTION_FIELD));
      if (messageId === undefined || !success) {
        throw new Refusal('I could not read that form. Please open it again from the menu of the message.');
      }
      return askAboutMessage(ctx.client, request, messageId, data, hooks);
    });
  }
}
