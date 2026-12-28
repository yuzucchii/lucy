import { ActionRow, AttachmentBuilder, Button, ButtonStyle } from 'seyfert';
import { NO_MENTIONS } from '../discord/reply';
import type { Reminder } from '../models/reminder';
import { nextOccurrence } from '../time';
import { REMINDER_CHOICES, type ReminderChoice, reminderButtonId } from './buttonId';
import { plainTime, repeatWords, shorten } from './texts';

/** What a reminder that has come is about, as its message says it. */
export interface DueItem {
  /** What to remind of. */
  readonly text: string;
  /** The message it is about, and where that is; absent when it is about none. */
  readonly about?: { readonly guildId: string; readonly channelId: string; readonly messageId: string };
}

/** Reminders that share a message: all of one person and one server. */
export type DueReminders = readonly [Reminder, ...Reminder[]];

/** The message that reminds someone. */
export interface DueMessage {
  /** Its text. */
  readonly content: string;
  /** The texts in full, when the message cannot hold them. */
  readonly files: AttachmentBuilder[];
  /** What can be chosen under it. */
  readonly components: ActionRow<Button>[];
  /** Lets it ping its person and nobody else, whatever the text holds. */
  readonly allowed_mentions: { readonly parse: never[]; readonly users: string[] };
}

/** How a message about reminders is written. */
export interface DueMessageOptions {
  /** Whether it is a direct message, in which there is nobody to tell apart. */
  readonly direct: boolean;
  /** The moment, in milliseconds since 1970. */
  readonly now: number;
}

const BUTTONS: Readonly<Record<ReminderChoice, { label: string; style: ButtonStyle.Success | ButtonStyle.Secondary }>> = {
  done: { label: 'Done', style: ButtonStyle.Success },
  '10m': { label: 'In 10 minutes', style: ButtonStyle.Secondary },
  '1h': { label: 'In 1 hour', style: ButtonStyle.Secondary },
  tomorrow: { label: 'Tomorrow', style: ButtonStyle.Secondary },
};

/** A reminder that comes later than this says why. */
const LATE_MS = 5 * 60_000;

/** The most characters several reminders in one message take. The rest of it is for the lines in small print. */
const MOST_LISTED = 1_700;

const LINK = String.raw`https://discord\.com/channels/(\d+)/(\d+)/(\d+)`;
/** The link at the end of a line that is one of several reminders. */
const ITEM_LINK = new RegExp(String.raw` \(\[message\]\(${LINK}\)\)$`);
/** The line with the link of a reminder that is alone in its message. */
const LINK_LINE = new RegExp(String.raw`^-# \[Jump to the message\]\(${LINK}\)$`);

const ITEM = '- ';

function linkTo({ guildId, channelId, messageId }: Reminder): string | undefined {
  return messageId === null ? undefined : `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

/** What stands before the text: a mention, so that its person is pinged, and nothing else that hides the text. */
function opening(userId: string, direct: boolean): string {
  return direct ? '⏰ ' : `⏰ <@${userId}> `;
}

/** All reminders in full, for a file. */
function fullList(reminders: readonly Reminder[]): string {
  return reminders
    .map((reminder: Reminder): string => {
      const time = `${plainTime(reminder.dueAt, reminder.timeZone)} (${reminder.timeZone})`;
      return [time, reminder.text, linkTo(reminder)].filter(Boolean).join('\n');
    })
    .join('\n\n');
}

/** The small print about when a reminder was due. */
function lateLine(reminders: readonly Reminder[], now: number): string | undefined {
  const late = reminders.filter(({ dueAt }: Reminder): boolean => now - dueAt > LATE_MS).length;
  if (!late) return undefined;
  if (reminders.length === 1) return '-# I was offline when this was due.';
  return `-# I was offline when ${late === reminders.length ? '' : 'some of '}these were due.`;
}

/**
 * Writes the message for reminders that have come. The text comes first, so that a locked phone shows it. Each text is
 * one line, as `Reminders` keeps it, so that {@link readDueMessage} can read them again.
 *
 * @param reminders The reminders.
 * @param options Whether it is a direct message, and the time.
 * @returns The message.
 */
export function dueMessage(reminders: DueReminders, { direct, now }: DueMessageOptions): DueMessage {
  const [first] = reminders;
  const { userId, guildId, channelId } = first;
  const start = opening(userId, direct);
  const small: (string | undefined)[] = [];
  let body = first.text;
  let isWhole = true;
  if (reminders.length > 1) {
    const heading = `${reminders.length} reminders:`;
    const lines = reminders.map((reminder: Reminder): string => {
      const link = linkTo(reminder);
      return `${ITEM}${reminder.text}${link === undefined ? '' : ` ([message](${link}))`}`;
    });
    const whole = [heading, ...lines].join('\n');
    isWhole = whole.length <= MOST_LISTED;
    const room = Math.floor((MOST_LISTED - heading.length) / reminders.length) - ITEM.length - 1;
    body = isWhole
      ? whole
      : [heading, ...reminders.map(({ text }: Reminder): string => `${ITEM}${shorten(text, room)}`)].join('\n');
    if (!isWhole) small.push('-# The file has them in full. To put one off, set it again with /remind me.');
  } else {
    const link = linkTo(first);
    if (link !== undefined) small.push(`-# [Jump to the message](${link})`);
    if (first.repeat !== 'none') {
      const next = nextOccurrence({ ...first, repeat: first.repeat, zone: first.timeZone, after: now });
      small.push(`-# This comes ${repeatWords(first.repeat)}. Next time: <t:${Math.floor(next / 1000)}:F>`);
    }
  }
  small.push(lateLine(reminders, now));
  // A text that was cut cannot be put off: what is set anew would lack its end.
  const choices = isWhole ? REMINDER_CHOICES : (['done'] as const);
  return {
    content: [`${start}${body}`, ...small.filter((line: string | undefined): boolean => line !== undefined)].join('\n'),
    files: isWhole
      ? []
      : [new AttachmentBuilder().setName('reminders.txt').setFile('buffer', Buffer.from(fullList(reminders), 'utf8'))],
    components: [
      new ActionRow<Button>().addComponents(
        choices.map((choice: ReminderChoice): Button => {
          const { label, style } = BUTTONS[choice];
          return new Button()
            .setCustomId(reminderButtonId({ choice, userId, guildId, channelId }))
            .setLabel(label)
            .setStyle(style);
        }),
      ),
    ],
    allowed_mentions: { ...NO_MENTIONS, users: [userId] },
  };
}

/** The message a link leads to. */
function aboutOf(match: RegExpExecArray | null): Pick<DueItem, 'about'> {
  const [, guildId, channelId, messageId] = match ?? [];
  if (guildId === undefined || channelId === undefined || messageId === undefined) return {};
  return { about: { guildId, channelId, messageId } };
}

/**
 * Reads what a message of {@link dueMessage} reminded of. This is all that is left of a reminder that has come.
 *
 * @param content The text of the message.
 * @param userId Whom it is for.
 * @param direct Whether it is a direct message.
 * @returns What it reminded of; nothing when it is no such message.
 */
export function readDueMessage(content: string, userId: string, direct: boolean): DueItem[] {
  const start = opening(userId, direct);
  const [head = '', ...rest] = content.split('\n');
  if (!head.startsWith(start)) return [];
  const listed = rest.filter((line: string): boolean => line.startsWith(ITEM));
  if (listed.length) {
    return listed.map((line: string): DueItem => ({
      text: line.slice(ITEM.length).replace(ITEM_LINK, ''),
      ...aboutOf(ITEM_LINK.exec(line)),
    }));
  }
  const text = head.slice(start.length);
  if (!text) return [];
  const link = rest
    .map((line: string): RegExpExecArray | null => LINK_LINE.exec(line))
    .find((match: RegExpExecArray | null): boolean => match !== null);
  return [{ text, ...aboutOf(link ?? null) }];
}
