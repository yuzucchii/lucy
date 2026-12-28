import { type DayPart, hourOf } from './clock';
import { dateExists, type DateProblem } from './day';
import { type Length, readLength } from './length';
import { type Reading, readTime, tidy } from './reading';
import { inZone } from './zone';

/** What a text about the past is read against. */
export interface PastOptions {
  /** The moment it was written, in milliseconds since 1970. */
  now: number;
  /** The time zone of whoever wrote it, as `findTimeZone` gives it. */
  zone: string;
}

/** The moment in the past someone means. */
export interface PastMoment {
  /** The moment, in milliseconds since 1970. It is never ahead. */
  at: number;
  /** A sentence for them when what they typed fits two moments or none, such as when the clocks changed just then. */
  note?: string;
}

/** Why a text names no moment in the past. */
export interface PastProblem {
  /** A short sentence for whoever wrote it that says what works. */
  problem: string;
}

/** A day that was said by its distance from today. */
interface DayBack {
  /** The text with the word "today" in place of that day, which leaves its time to the other readers. */
  text: string;
  /** How far back the day is. */
  back: { months?: number; days?: number };
}

/** The furthest back a moment may be. */
const MOST_YEARS = 100;
const MOST_DAYS = MOST_YEARS * 366;
const DAY_MS = 86_400_000;

const AHEAD = 'That time is still ahead. Please give me one that is over, like `yesterday 18:00`.';
const TOO_FAR = `That is more than ${MOST_YEARS} years ago. Please pick a later time.`;
const CONTRADICTION = 'The time and the part of the day do not fit together. Try `yesterday 18:30`.';

const YESTERDAY = /(?<=^| )(?:the )?(day before )?yesterday(?= |$)/;
const LAST_EVENING = /(?<=^| )last (?=(?:evening|night)(?: |$))/;
const LAST_SPAN = /(?<=^| )(?:the )?(?:last|past) (week|month|year)(?= |$)/;
const LAST_WEEKDAY = /(?<=^| )last (?=(?:mon|tue|wed|thu|fri|sat|sun))/;
/** `last 3 days`, `past hour`: a length that ends now. */
const LAST_LENGTH = /^(?:the )?(?:last|past) (?=[^ ])/;
const AGO = /^(.+?) ago(?= |$)/;

const SPANS: Readonly<Partial<Record<string, DayBack['back']>>> = {
  week: { days: 7 },
  month: { months: 1 },
  year: { months: 12 },
};

/**
 * Says why a text could not be read, with an example that works.
 *
 * @param why What is wrong with its date; undefined when it is no day or time at all.
 * @param options What it is read against; the example is a day a week earlier.
 * @returns The sentence.
 */
function unreadable(why: DateProblem | undefined, { now, zone }: PastOptions): PastProblem {
  const example = inZone(now, zone).toPlainDate().subtract({ days: 7 }).toString();
  switch (why) {
    case 'ambiguous':
      return { problem: `I cannot tell the day from the month there. Please write the date like \`${example}\`.` };
    case 'impossible':
      return { problem: `There is no such date. Please check the day, or write it like \`${example}\`.` };
    case undefined:
      return {
        problem: `I could not read that as a time in the past. Try \`3h\`, \`yesterday\`, \`last monday\`, \`2 weeks ago\` or \`${example} 18:30\`.`,
      };
  }
}

/** Whether a length is certainly too long. What is let through is still compared with the calendar. */
function isTooLong({ months, days, milliseconds }: Length): boolean {
  return months * 28 + days + milliseconds / DAY_MS > MOST_DAYS;
}

/** The moment a length of time ago. Days and months keep the time on the clock; hours are counted as they passed. */
function before({ months, days, milliseconds }: Length, { now, zone }: PastOptions): PastMoment {
  return { at: inZone(now, zone).subtract({ months, days }).epochMilliseconds - milliseconds };
}

/**
 * Finds the length before "ago", also when a time stands before it, as in `at 18:00 3 days ago`.
 *
 * @param text What stands before "ago".
 * @returns The length and what stands before it; undefined when there is no length.
 */
function lengthAtEnd(text: string): { length: Length; before: string } | undefined {
  const words = text.split(' ');
  for (let start = 0; start < words.length; start++) {
    const length = readLength(words.slice(start).join(' '));
    if (length) return { length, before: words.slice(0, start).join(' ') };
  }
  return undefined;
}

/**
 * Reads a length of time that ends now, such as `3h`, `last 3 days`, `past hour` or `3 days ago`.
 *
 * @param text The text as `tidy` gives it.
 * @returns The length, or undefined when the text is anything else or more than that.
 */
function readLengthBack(text: string): Length | undefined {
  const length = text.replace(LAST_LENGTH, '').replace(/ ago$/, '');
  // "The last hour" is one hour, which the reader of lengths wants to be told.
  return readLength(length) ?? (length === text ? undefined : readLength(`a ${length}`));
}

/**
 * Finds a day that is said by its distance from today, such as `yesterday`, `last week` or the one of
 * `2 weeks ago at 9`.
 *
 * @param text The text as `tidy` gives it.
 * @returns The day and the rest of the text; undefined when the text names no such day.
 */
function readDayBack(text: string): DayBack | undefined {
  const yesterday = YESTERDAY.exec(text);
  if (yesterday) return { text: text.replace(YESTERDAY, 'today'), back: { days: yesterday[1] ? 2 : 1 } };
  if (LAST_EVENING.test(text)) return { text: text.replace(LAST_EVENING, 'today '), back: { days: 1 } };
  const span = SPANS[LAST_SPAN.exec(text)?.[1] ?? ''];
  if (span) return { text: text.replace(LAST_SPAN, 'today'), back: span };
  const [written = '', said = ''] = AGO.exec(text) ?? [];
  const found = lengthAtEnd(said);
  // "3 hours ago at 18:00" says two times, and "3 days ago" alone is a moment and no day.
  if (!found || found.length.milliseconds) return undefined;
  const rest = `${found.before} today${text.slice(written.length)}`.trim();
  const { months, days } = found.length;
  return rest === 'today' ? undefined : { text: rest, back: { months, days } };
}

/** The first hour of a part of the day: whoever looks back from it wants all of that part. */
function startOf(part: DayPart): number | undefined {
  const hours = Array.from({ length: 24 }, (_: unknown, hour: number): number => hour);
  return hours.find((hour: number): boolean => hour === hourOf(clockAt(hour), part));
}

/** A full hour that can only be meant as it is. */
function clockAt(hour: number): NonNullable<Reading['clock']> {
  return { hour, minute: 0, second: 0, millisecond: 0, certain: true };
}

/**
 * The dates a reading may mean, the latest first.
 *
 * @param reading What was read.
 * @param isLast Whether it says "last", which on a Friday makes "last friday" the one a week ago.
 * @param local The moment it was written, where it was written.
 * @returns The dates, or why there is none.
 */
function datesOf(
  { day, weekday, part }: Reading,
  isLast: boolean,
  local: Temporal.ZonedDateTime,
): Temporal.PlainDate[] | PastProblem {
  const today = local.toPlainDate();
  const back = (...days: number[]): Temporal.PlainDate[] =>
    days.map((count: number): Temporal.PlainDate => today.subtract({ days: count }));
  if (day?.kind === 'ahead') {
    // A night goes on after its midnight: at one o'clock, "tonight" is the one that began yesterday.
    const began = part === 'night' ? (hourOf(clockAt(local.hour), part) ?? 0) : 0;
    return day.months || day.days ? { problem: AHEAD } : back(began >= 24 ? 1 : 0);
  }
  if (day) {
    const { year, month, day: ofMonth } = day;
    const date = year === undefined ? latestDate(today, month, ofMonth) : new Temporal.PlainDate(year, month, ofMonth);
    if (!weekday || date.dayOfWeek === weekday) return [date];
    const name = date.toLocaleString('en-GB', { weekday: 'long' });
    return { problem: `${date.toString()} was a ${name}. Please check the day or the date.` };
  }
  if (weekday) {
    const latest = (today.dayOfWeek - weekday + 7) % 7;
    return latest || !isLast ? back(latest, latest + 7) : back(7);
  }
  return back(0, 1, 2);
}

/** The date a day and a month mean when no year is said: the latest one there was, today included. */
function latestDate(today: Temporal.PlainDate, month: number, day: number): Temporal.PlainDate {
  for (let year = today.year; ; year--) {
    if (!dateExists(month, day, year)) continue;
    const date = new Temporal.PlainDate(year, month, day);
    if (Temporal.PlainDate.compare(date, today) <= 0) return date;
  }
}

/**
 * Finds the moment at which the clock in a zone showed a time. One that a clock change skipped moves forward by as
 * much as the clocks did; of one that came twice it is the first.
 *
 * @param wall The date and time the clock showed.
 * @param zone The time zone.
 * @returns The moment, with a note about the clock change if there was one.
 */
function momentOf(wall: Temporal.PlainDateTime, zone: string): PastMoment {
  const [first, second] = [wall.toZonedDateTime(zone), wall.toZonedDateTime(zone, { disambiguation: 'later' })];
  const at = first.epochMilliseconds;
  const typed = wall.toPlainTime().toString({ smallestUnit: 'minute' });
  const shown = first.toPlainTime().toString({ smallestUnit: 'minute' });
  if (shown !== typed) return { at, note: `The clocks changed and skipped ${typed} that day, so I took ${shown}.` };
  if (second.epochMilliseconds === at) return { at };
  return { at, note: `The clocks changed and ${typed} came twice that day. I took the first one.` };
}

/**
 * Finds the latest moment that a day and a time can mean and that is not ahead.
 *
 * @param reading What was read.
 * @param options What it is read against.
 * @param isLast Whether it says "last".
 * @param back How far back its day is, when it is said by its distance from today.
 * @returns The moment, or why there is none.
 */
function resolve(
  reading: Reading,
  { now, zone }: PastOptions,
  isLast: boolean,
  back: DayBack['back'] | undefined,
): PastMoment | PastProblem {
  const { clock, part, day, weekday, next } = reading;
  if (next) return { problem: AHEAD };
  const hour = clock ? hourOf(clock, part) : part ? startOf(part) : 0;
  if (hour === undefined) return { problem: CONTRADICTION };
  const local = inZone(now, zone);
  const dates = back ? [local.toPlainDate().subtract(back)] : datesOf(reading, isLast, local);
  if ('problem' in dates) return dates;
  const { minute = 0, second = 0, millisecond = 0 } = clock ?? {};
  for (const date of dates) {
    const wall = date
      .add({ days: Math.floor(hour / 24) })
      .toPlainDateTime({ hour: hour % 24, minute, second, millisecond });
    const moment = momentOf(wall, clock?.offset ?? zone);
    if (moment.at > now) continue;
    // Nobody typed the time of a day that is meant from its start.
    if (!clock) return { at: moment.at };
    if (!clock.midnight || part || (day ?? weekday) === undefined || moment.note) return moment;
    const name = date.toLocaleString('en-GB', { weekday: 'long' });
    return { ...moment, note: `I took midnight as the start of ${name}.` };
  }
  return { problem: AHEAD };
}

/**
 * Reads a text that is not merely "now".
 *
 * @param text The text as `tidy` gives it.
 * @param options What it is read against.
 * @returns The moment, or why there is none.
 */
function readMoment(text: string, options: PastOptions): PastMoment | PastProblem {
  const dayBack = readDayBack(text);
  const length = dayBack ? undefined : readLengthBack(text);
  if (isTooLong({ months: 0, days: 0, milliseconds: 0, ...(dayBack?.back ?? length) })) return { problem: TOO_FAR };
  if (length) return before(length, options);
  const isLast = LAST_WEEKDAY.test(text);
  const read = readTime(dayBack?.text ?? text.replace(LAST_WEEKDAY, ''));
  if (read === undefined || typeof read === 'string') return unreadable(read, options);
  // What is a length only now says "in" or "from now".
  return 'milliseconds' in read ? { problem: AHEAD } : resolve(read, options, isLast, dayBack?.back);
}

/**
 * Reads which moment in the past someone means: how long ago it was, such as `3h`, `2 weeks ago` or `last 3 days`, or
 * a day, a time or both, such as `yesterday`, `last monday at 18:00` or `2026-12-24`. Whoever names a day or a part of
 * it without a time means its start, and a date without a year is the latest there was.
 *
 * @param text What they typed.
 * @param options The moment they typed it and their time zone.
 * @returns The moment, which is over, or a sentence that says what works.
 */
export function parsePast(text: string, options: PastOptions): PastMoment | PastProblem {
  const { now, zone } = options;
  const tidied = tidy(text).replace(/^since /, '');
  if (tidied === 'now') return { at: now };
  const moment = readMoment(tidied, options);
  if ('problem' in moment) return moment;
  const furthest = inZone(now, zone).subtract({ years: MOST_YEARS }).epochMilliseconds;
  return moment.at < furthest ? { problem: TOO_FAR } : moment;
}
