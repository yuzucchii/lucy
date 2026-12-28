import { Label, Modal, TextInput, TextInputStyle } from 'seyfert';
import { z } from 'zod';

/** Matches the custom ids of the form that asks about a message. */
export const ABOUT_FORM = /^digest:about:/;
/** The custom id of the field for the question. */
export const QUESTION_FIELD = 'question';
/** The most characters of a question about a message. */
export const ABOUT_QUESTION_MAX = 1000;

const formIdSchema = z.tuple([z.literal('digest'), z.literal('about'), z.string().regex(/^\d{1,20}$/)]);

/**
 * The form in which someone asks about a message.
 *
 * @param messageId The message.
 * @returns The form.
 */
export function aboutForm(messageId: string): Modal {
  const question = new TextInput()
    .setCustomId(QUESTION_FIELD)
    .setStyle(TextInputStyle.Paragraph)
    .setLength({ max: ABOUT_QUESTION_MAX })
    .setPlaceholder('What does that mean for us?')
    .setRequired(false);
  return new Modal()
    .setCustomId(`digest:about:${messageId}`)
    .setTitle('Ask about this message')
    .addComponents(
      new Label()
        .setLabel('Your question')
        .setDescription('Leave it empty and I explain the message.')
        .setComponent(question),
    );
}

/**
 * Reads which message a form is about.
 *
 * @param customId The custom id of the form, which can be anything.
 * @returns The id of the message, or undefined when it names none.
 */
export function readAboutForm(customId: string): string | undefined {
  return formIdSchema.safeParse(customId.split(':')).data?.[2];
}
