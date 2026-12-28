import type { Reminder, Repeat } from '../models/reminder';
import { inZone } from '../time/zone';

/** How each repeat is said; nothing for a reminder that comes once. */
const REPEAT_WORDS: Readonly<Record<Repeat, string>> = {
  none: '',
  daily: 'every day',
  weekdays: 'every weekday',
  weekly: 'every week',
  monthly: 'every month',
};

/** A reminder that was just made, with what its person has to know about how it was understood. */
export interface SetReminder {
  /** The reminder. */
  readonly reminder: Reminder;
  /** A sentence about its time when that was not simply taken as typed. */
  readonly note?: string;
  /** The time zone that was taken because the person has set none; absent when it makes no difference to the time. */
  readonly assumedZone?: string;
}

/**
 * Says how often a reminder comes.
 *
 * @param repeat Its repeat.
 * @returns Such as `every day`; an empty text for one that comes once.
 */
export function repeatWords(repeat: Repeat): string {
  return REPEAT_WORDS[repeat];
}

/**
 * A moment as Discord shows it to everyone in their own time zone.
 *
 * @param at The moment, in milliseconds since 1970.
 * @returns The date and time, and how far off it is.
 */
export function shownTime(at: number): string {
  const seconds = Math.floor(at / 1000);
  return `<t:${seconds}:F> (<t:${seconds}:R>)`;
}

/**
 * A moment in words, for where Discord shows no timestamps: while someone types, in menus and in files.
 *
 * @param at The moment, in milliseconds since 1970.
 * @param zone The time zone.
 * @returns Such as `Mon 28 Dec 2026, 09:00`.
 */
export function plainTime(at: number, zone: string): string {
  const local = inZone(at, zone);
  const date = local.toPlainDate();
  const weekday = date.toLocaleString('en-GB', { weekday: 'short' });
  const month = date.toLocaleString('en-GB', { month: 'short' });
  return `${weekday} ${date.day} ${month} ${date.year}, ${local.toPlainTime().toString({ smallestUnit: 'minute' })}`;
}

/**
 * The start of a text, marked when it goes on.
 *
 * @param text The text.
 * @param most The most characters to give.
 * @returns At most that many characters of it.
 */
export function shorten(text: string, most: number): string {
  return text.length > most ? `${text.slice(0, most - 1).toWellFormed()}…` : text;
}

/**
 * Says in small print which time zone was taken for someone who has set none.
 *
 * @param zone The time zone.
 * @returns The line.
 */
export function assumedZoneLine(zone: string): string {
  return `-# I took ${zone} as your time zone. If that is not yours, tell me with /remind zone.`;
}

/**
 * Tells someone that their reminder is set.
 *
 * @param set The reminder and how it was understood.
 * @returns The text.
 */
export function setAnswer({ reminder, note, assumedZone }: SetReminder): string {
  const every = repeatWords(reminder.repeat);
  const how = `${every && `, then ${every}`}${reminder.private ? ', in a direct message' : ''}`;
  return [
    `I will remind you on ${shownTime(reminder.dueAt)}${how}: ${reminder.text}`,
    ...(note === undefined ? [] : [note]),
    ...(assumedZone === undefined ? [] : [assumedZoneLine(assumedZone)]),
  ].join('\n');
}
