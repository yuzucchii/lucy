import { ActionRow, StringSelectMenu, StringSelectOption } from 'seyfert';
import type { Reminder } from '../models/reminder';
import type { PrivateAnswer } from './privateAnswer';
import { plainTime, repeatWords, shorten, shownTime } from './texts';

/** The custom id of the menu that removes reminders. */
export const REMINDER_PICKER = 'reminders:remove';

/** The most options Discord takes in a menu. */
const MOST_OPTIONS = 25;
/** The most characters of the reminders in one message, which leaves room for a heading. */
const MOST_CHARS = 1_800;
/** The most of a text that is shown in the list. */
const SHOWN_TEXT = 200;
/** The most characters of the name of an option. */
const OPTION_NAME = 100;

const HEADING = 'Your reminders, soonest first:';
const NONE = 'You have no reminders. Set one with /remind me, or just ask me to remind you.';

/** A reminder as a line of the list. */
function lineOf({ dueAt, repeat, private: alone, text }: Reminder): string {
  const how = [repeatWords(repeat), alone && 'in a direct message'].filter(Boolean).join(', ');
  return `- ${shownTime(dueAt)}${how && `, ${how}`}: ${shorten(text, SHOWN_TEXT)}`;
}

/** The menu that removes some reminders. */
function picker(reminders: readonly Reminder[]): ActionRow<StringSelectMenu> {
  const options = reminders.map(({ id, text, dueAt, timeZone }: Reminder): StringSelectOption =>
    new StringSelectOption()
      .setLabel(shorten(text, OPTION_NAME))
      .setDescription(plainTime(dueAt, timeZone))
      .setValue(String(id)),
  );
  return new ActionRow<StringSelectMenu>().addComponents(
    new StringSelectMenu()
      .setCustomId(REMINDER_PICKER)
      .setPlaceholder('Remove reminders')
      .setValuesLength({ min: 1, max: options.length })
      .setOptions(options),
  );
}

/**
 * Lists someone's reminders, each message with a menu that removes those it shows.
 *
 * @param reminders The reminders, in the order to show them.
 * @param heading What stands above them.
 * @returns The messages; one that says so when there are no reminders.
 */
export function listPages(
  reminders: readonly Reminder[],
  heading: string = HEADING,
): [PrivateAnswer, ...PrivateAnswer[]] {
  const pages: { lines: string[]; reminders: Reminder[] }[] = [];
  for (const reminder of reminders) {
    const line = lineOf(reminder);
    const page = pages.at(-1);
    const fits =
      page &&
      page.reminders.length < MOST_OPTIONS &&
      page.lines.reduce((sum: number, { length }: string): number => sum + length + 1, line.length) <= MOST_CHARS;
    if (fits) {
      page.lines.push(line);
      page.reminders.push(reminder);
    } else {
      pages.push({ lines: [line], reminders: [reminder] });
    }
  }
  const [first, ...rest] = pages.map(({ lines, reminders: shown }: (typeof pages)[number], i: number): PrivateAnswer => ({
    content: [...(i ? [] : [heading]), ...lines].join('\n'),
    components: [picker(shown)],
  }));
  return first ? [first, ...rest] : [{ content: NONE, components: [] }];
}
