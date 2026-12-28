import { ActionRow, Button, ButtonStyle, Embed, StringSelectMenu, StringSelectOption } from 'seyfert';
import type { SoulChange, SoulFile } from '../soul';
import type { Character, CharacterFolder } from '../souls';
import { NO_MENTIONS } from './reply';

/** The custom id of the menu of characters. */
export const SOUL_PICKER = 'soul:pick';
/** The custom id of the button that goes back to that menu. */
export const SOUL_BACK = 'soul:back';
/** Matches the custom ids of the buttons under a character. */
export const SOUL_CARD_BUTTON = /^soul:(?:use:|back$)/;
/** Matches the custom ids of the buttons that take a change back. */
export const SOUL_UNDO_BUTTON = /^soul:undo:/;

/** The most entries of a menu in Discord. */
const MOST_OPTIONS = 25;

/**
 * A message about the personality. It says of every part what it is, also when there is none: it takes the place of the
 * one before, and what is left out would stay.
 */
export interface SoulCard {
  /** Its text. */
  content: string;
  /** The character it shows. */
  embeds: Embed[];
  /** Its menu or its buttons. */
  components: ActionRow<Button | StringSelectMenu>[];
  /** Keeps what is shown from pinging anyone. */
  allowed_mentions: typeof NO_MENTIONS;
}

/** Small print, for each line that has something to say. */
function smallPrint(lines: readonly (string | false)[]): string {
  return lines.flatMap((line: string | false): string[] => (line === false ? [] : [`\n-# ${line}`])).join('');
}

/**
 * Offers the characters in a menu.
 *
 * @param folder The characters, and what was left out.
 * @param soul The personality in use.
 * @returns The message.
 */
export function pickerCard({ characters, unreadable }: CharacterFolder, soul: SoulFile): SoulCard {
  const offered = characters.slice(0, MOST_OPTIONS);
  const beyond = characters.length - offered.length;
  const notes = smallPrint([
    `In use now: ${soul.character === undefined ? 'a text of your own' : `**${soul.character}**`}.`,
    unreadable.length > 0 && 'Something in the folder of characters could not be read. The log says what.',
    beyond > 0 && `The menu holds ${MOST_OPTIONS}, so ${beyond} more are left out.`,
  ]);
  const card = { embeds: [], allowed_mentions: NO_MENTIONS };
  if (!offered.length) return { ...card, content: `There are no characters to choose from.${notes}`, components: [] };
  const menu = new StringSelectMenu()
    .setCustomId(SOUL_PICKER)
    .setPlaceholder('Choose a character')
    .setOptions(
      offered.map(({ id, name, tagline }: Character): StringSelectOption =>
        new StringSelectOption().setValue(id).setLabel(name).setDescription(tagline),
      ),
    );
  return {
    ...card,
    content: `Who should I be? Choose one to have a look. Nothing changes until you press **Use this**.${notes}`,
    components: [new ActionRow<StringSelectMenu>().addComponents(menu)],
  };
}

/**
 * Shows one character with the buttons to use it and to go back to the menu.
 *
 * @param character The character.
 * @returns The message.
 */
export function characterCard({ id, name, tagline, sample, text }: Character): SoulCard {
  // The text of a character can be as long as two messages, and a text block holds it whole.
  const shown = new Embed().setTitle(name).setDescription(text);
  if (sample) shown.setFields([{ name: 'How it sounds', value: `> ${sample.asks}\n${sample.answers}` }]);
  return {
    content: tagline,
    embeds: [shown],
    components: [
      new ActionRow<Button>().addComponents(
        new Button().setCustomId(`soul:use:${id}`).setLabel('Use this').setStyle(ButtonStyle.Success),
        new Button().setCustomId(SOUL_BACK).setLabel('Back').setStyle(ButtonStyle.Secondary),
      ),
    ],
    allowed_mentions: NO_MENTIONS,
  };
}

/**
 * Says what is in use after a change, with the button that takes the change back.
 *
 * @param done What was done, as a sentence.
 * @param change What is in use now, and what can be brought back.
 * @returns The message.
 */
export function changedCard(done: string, { soul, undo }: SoulChange): SoulCard {
  const who = soul.character === undefined ? 'Your own text' : `**${soul.character}**`;
  const components =
    undo === undefined
      ? []
      : [
          new ActionRow<Button>().addComponents(
            new Button().setCustomId(`soul:undo:${undo}`).setLabel('Undo').setStyle(ButtonStyle.Secondary),
          ),
        ];
  return {
    content: `${done} ${who} is in use from the next answer on.`,
    embeds: [],
    components,
    allowed_mentions: NO_MENTIONS,
  };
}
