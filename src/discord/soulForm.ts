import { Label, Modal, TextInput, TextInputStyle } from 'seyfert';
import { SOUL_MAX_CHARS } from '../config';

/** The custom id of the edit form. */
export const SOUL_FORM = 'soul:edit';
/** The custom id of the form's text field. */
export const SOUL_FIELD = 'soul';

/**
 * The form in which the owner writes the personality.
 *
 * @param current The text to start from.
 * @returns The form.
 */
export function soulForm(current: string): Modal {
  const input = new TextInput()
    .setCustomId(SOUL_FIELD)
    .setStyle(TextInputStyle.Paragraph)
    .setLength({ max: SOUL_MAX_CHARS })
    .setRequired(true);
  if (current) input.setValue(current);
  return new Modal()
    .setCustomId(SOUL_FORM)
    .setTitle('Personality')
    .addComponents(new Label().setLabel('SOUL.md').setComponent(input));
}
