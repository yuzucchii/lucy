import { Middlewares, ModalCommand, type ModalContext } from 'seyfert';
import { z } from 'zod';
import { Refusal } from '../refusal';
import { NOTE_FIELD, readReminderForm, REMINDER_FORM, WHEN_FIELD } from '../reminders/form';
import { answerPrivately, type PrivateAnswer } from '../reminders/privateAnswer';
import { setAnswer } from '../reminders/texts';

const fieldsSchema = z.object({ when: z.string(), note: z.string().default('') });

/** What a reminder says when its person wrote no note. The message itself is not repeated: it may be deleted by then. */
const NO_NOTE = 'Have another look at this message.';

@Middlewares(['needsReminders'])
/** Sets the reminder about a message that was asked for with the form of `Remind me`. */
export default class ReminderFormSent extends ModalCommand {
  /** Which submitted forms come here. */
  override customId = REMINDER_FORM;

  /**
   * @param ctx The sent form.
   * @returns Once it is answered.
   */
  async run(ctx: ModalContext): Promise<void> {
    const { guildId, channelId, author, client } = ctx;
    if (!guildId) return;
    await answerPrivately(ctx, async (): Promise<PrivateAnswer[]> => {
      const messageId = readReminderForm(ctx.customId);
      const { success, data } = fieldsSchema.safeParse({
        when: ctx.getInputValue(WHEN_FIELD),
        note: ctx.getInputValue(NOTE_FIELD),
      });
      if (messageId === undefined || !success) {
        throw new Refusal('I could not read that form. Please open it again from the menu of the message.');
      }
      const set = await client.services.reminders.set({
        userId: author.id,
        guildId,
        channelId,
        messageId,
        when: data.when,
        text: data.note.trim() || NO_NOTE,
        repeat: 'none',
        private: false,
      });
      return [{ content: setAnswer(set) }];
    });
  }
}
