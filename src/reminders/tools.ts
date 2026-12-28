import { z } from 'zod';
import type { Reminder } from '../models/reminder';
import type { PeopleSettings } from '../people';
import { Refusal } from '../refusal';
import { repeatSchema } from '../time';
import { localTime } from '../time/zone';
import { defineTool, type OwnTool, type ToolScope } from '../tools/tool';
import type { Reminders } from './reminders';
import { repeatWords, shorten, shownTime } from './texts';

/** What the tools for reminders work with. */
export interface ReminderToolOptions {
  /** Keeps and sends the reminders. */
  readonly reminders: Reminders;
  /** Says in which time zone the asker's times are meant, and keeps the one they name. */
  readonly people: PeopleSettings;
}

const setInput = z.strictObject({
  when: z
    .string()
    .max(200)
    .describe(
      'When, in English and as they said it: `in 20 minutes`, `tomorrow 9:00`, `friday 18:30`, `2026-12-31 23:00`. Do not work out the date yourself. For one that repeats, its first time.',
    ),
  what: z.string().describe('What to remind them of, in their language, short and without the time. One line.'),
  repeat: repeatSchema.optional().describe('Only when it is to come again and again, each time at the same time of day.'),
});

const cancelInput = z.strictObject({
  id: z.int().positive().describe('The number of the reminder, from list_reminders or set_reminder.'),
});

const zoneInput = z.strictObject({
  zone: z.string().max(100).describe('A city or a time zone, such as `Berlin`, `America/New_York` or `UTC+2`.'),
});

/** The most of each text in the list, so that 50 of them find room in one result. */
const LISTED_TEXT = 80;

/** The time zone the asker's times are shown in: the one they have set by now, which may be since they asked. */
async function zoneFor({ asker, timeZone }: ToolScope, people: PeopleSettings): Promise<string> {
  const { zone, own } = await people.timeZoneOf(asker.id);
  return own ? zone : timeZone;
}

/** What a reminder is about. A private one is not named to the model where others can read what it says. */
function aboutOf({ private: alone, text }: Reminder, scope: ToolScope): string {
  if (alone && !scope.private) return '(private: only /remind list shows what it is about)';
  return `“${shorten(text, LISTED_TEXT)}”`;
}

function describe(reminder: Reminder, zone: string, scope: ToolScope): string {
  const { id, dueAt, repeat } = reminder;
  const every = repeatWords(repeat);
  return `#${id}: ${localTime(dueAt, zone)}, ${shownTime(dueAt)}${every && `, ${every}`}: ${aboutOf(reminder, scope)}`;
}

async function setReminder(
  { when, what, repeat }: z.output<typeof setInput>,
  scope: ToolScope,
  { reminders }: ReminderToolOptions,
): Promise<string> {
  const { reminder, note, assumedZone } = await reminders.set({
    userId: scope.asker.id,
    guildId: scope.guildId,
    channelId: scope.channelId,
    messageId: scope.messageId ?? null,
    when,
    text: what,
    repeat: repeat ?? 'none',
    private: scope.private,
    fallbackZone: scope.timeZone,
  });
  return [
    `The reminder is set. ${describe(reminder, reminder.timeZone, scope)}`,
    reminder.private && 'It will come as a direct message, because they asked in private. Say so.',
    `Tell them the time by writing exactly ${shownTime(reminder.dueAt)}, which everyone sees in their own time zone.`,
    note,
    assumedZone !== undefined &&
      `They have not told their time zone, so ${assumedZone} was taken. Say so in a few words, and that /remind zone or telling you where they live changes it.`,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Makes the tools with which the model sets, lists and removes the asker's own reminders, and keeps their time zone.
 *
 * @param options What they work with.
 * @returns The tools.
 */
export function createReminderTools(options: ReminderToolOptions): OwnTool[] {
  const { reminders, people } = options;
  return [
    defineTool({
      name: 'set_reminder',
      description:
        'Sets a reminder for the person who asks, and for nobody else. It comes in this channel and pings them, or as a direct message when they asked in private. Call it once for each thing they want to be reminded of.',
      input: setInput,
      status: (): string => 'setting a reminder',
      run: (input: z.output<typeof setInput>, scope: ToolScope): Promise<string> => setReminder(input, scope, options),
    }),
    defineTool({
      name: 'list_reminders',
      description: 'Lists the open reminders of the person who asks, soonest first, each with its number.',
      input: z.strictObject({}),
      status: (): string => 'looking at your reminders',
      run: async (_: Record<string, never>, scope: ToolScope): Promise<string> => {
        const own = await reminders.list(scope.asker.id);
        if (!own.length) return 'They have no reminders.';
        const zone = await zoneFor(scope, people);
        const lines = own.map((reminder: Reminder): string => describe(reminder, zone, scope));
        return [`They have ${own.length === 1 ? '1 reminder' : `${own.length} reminders`}, soonest first:`, ...lines].join('\n');
      },
    }),
    defineTool({
      name: 'cancel_reminder',
      description: 'Removes a reminder of the person who asks, for good. One that repeats does not come again.',
      input: cancelInput,
      status: (): string => 'removing a reminder',
      run: async ({ id }: z.output<typeof cancelInput>, scope: ToolScope): Promise<string> => {
        const [removed] = await reminders.cancel(scope.asker.id, [id]);
        if (!removed) throw new Refusal(`They have no reminder with the number ${id}. See list_reminders.`);
        return `Removed. ${describe(removed, await zoneFor(scope, people), scope)}`;
      },
    }),
    defineTool({
      name: 'set_time_zone',
      description:
        'Keeps the time zone of the person who asks. From then on their times are read and shown in it. Reminders that are set already stay as they are.',
      input: zoneInput,
      status: (): string => 'setting your time zone',
      run: async ({ zone }: z.output<typeof zoneInput>, scope: ToolScope): Promise<string> => {
        const kept = await people.setTimeZone(scope.asker.id, zone);
        return `Their time zone is ${kept} now. Reminders that were set before stay as they are.`;
      },
    }),
  ];
}
