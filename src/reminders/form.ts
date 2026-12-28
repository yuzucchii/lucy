import { Label, Modal, TextInput, TextInputStyle } from 'seyfert';
import { z } from 'zod';
import { REMINDER_TEXT_MAX } from './reminders';

/** The most characters in which a time can be said. Discord takes no more in what it offers while someone types. */
export const WHEN_MAX = 100;

/** Matches the custom ids of the form that sets a reminder about a message. */
export const REMINDER_FORM = /^reminders:about:/;
/** The custom id of the field that says when. */
export const WHEN_FIELD = 'when';
/** The custom id of the field for a note. */
export const NOTE_FIELD = 'note';

const formIdSchema = z.tuple([z.literal('reminders'), z.literal('about'), z.string().regex(/^\d{1,20}$/)]);

/**
 * The form in which someone says when to be reminded of a message.
 *
 * @param messageId The message.
 * @returns The form.
 */
export function reminderForm(messageId: string): Modal {
  const when = new TextInput()
    .setCustomId(WHEN_FIELD)
    .setStyle(TextInputStyle.Short)
    .setLength({ max: WHEN_MAX })
    .setValue('in 1 hour')
    .setRequired(true);
  const note = new TextInput()
    .setCustomId(NOTE_FIELD)
    .setStyle(TextInputStyle.Short)
    .setLength({ max: REMINDER_TEXT_MAX })
    .setPlaceholder('What to remind you of')
    .setRequired(false);
  return new Modal()
    .setCustomId(`reminders:about:${messageId}`)
    .setTitle('Remind me')
    .addComponents(
      new Label().setLabel('When').setDescription('Such as 20m, tomorrow 9:00 or friday 18:30').setComponent(when),
      new Label().setLabel('Note').setDescription('I link to the message in any case.').setComponent(note),
    );
}

/**
 * Reads which message a form is about.
 *
 * @param customId The custom id of the form, which can be anything.
 * @returns The id of the message, or undefined when it names none.
 */
export function readReminderForm(customId: string): string | undefined {
  return formIdSchema.safeParse(customId.split(':')).data?.[2];
}
