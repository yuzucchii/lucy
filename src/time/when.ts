import { hourOf } from './clock';
import { dateExists, type DateProblem, type Day } from './day';
import type { Length } from './length';
import { type Reading, readTime, tidy } from './reading';
import { inZone } from './zone';

/** What a text is read against. */
export interface WhenOptions {
  /** The moment it was written, in milliseconds since 1970. */
  now: number;
  /** The time zone of whoever wrote it, as `findTimeZone` gives it. */
  zone: string;
}

/** The moment someone means. */
export interface Moment {
  /** The moment, in milliseconds since 1970. It is always ahead. */
  at: number;
  /** A sentence for them when the time was not simply taken as typed, such as when the clocks change just then. */
  note?: string;
}

/** Why a text names no moment that can be used. */
export interface WhenProblem {
  /** A short sentence for whoever wrote it that says what works. */
  problem: string;
}

/** The furthest ahead a moment may be. */
const MOST_YEARS = 2;
/** The days of the longest {@link MOST_YEARS} years there are. */
const MOST_DAYS = 731;
const DAY_MS = 86_400_000;

const PAST = 'That time is already over. Please give me one that is still ahead, like `tomorrow 9:00`.';
const TOO_FAR = `That is more than ${MOST_YEARS} years ahead. Please pick a time before that.`;
const CONTRADICTION = 'The time and the part of the day do not fit together. Try `tomorrow 18:30`.';

/** Words that only ever name something that is over. */
const OVER = /(?:^| )(?:yesterday|ago|last)(?: |$)/;

/**
 * Says why a text could not be read, with an example that works.
 *
 * @param why What is wrong with its date; undefined when it is no day or time at all.
 * @param options What it is read against; the example is a day a week later.
 * @returns The sentence.
 */
function unreadable(why: DateProblem | undefined, { now, zone }: WhenOptions): WhenProblem {
  const example = inZone(now, zone).toPlainDate().add({ days: 7 }).toString();
  switch (why) {
    case 'ambiguous':
      return { problem: `That date can be read in two ways. Please write it as year-month-day, like \`${example}\`.` };
    case 'impossible':
      return { problem: `That date is not in the calendar. Please check the day, or write it like \`${example}\`.` };
    case undefined:
      return {
        problem: `I could not read that as a time. Try \`20m\`, \`tomorrow 9:00\`, \`friday 18:30\` or \`${example} 18:30\`.`,
      };
  }
}

/**
 * Says that "tonight" is over when it came without a time, with times that are still ahead.
 *
 * @param options What it was read against.
 * @returns The sentence.
 */
function tonightIsOver({ now, zone }: WhenOptions): WhenProblem {
  const example = inZone(now, zone).hour < 23 ? 'tonight at 23:00' : 'tonight at 1:00';
  return { problem: `${hourOf(undefined, 'night')}:00 is already over tonight. Try \`${example}\` or \`in 1 hour\`.` };
}

/**
 * Whether a length is certainly past the furthest moment. What is let through is still compared with the calendar.
 *
 * @param length The length.
 * @returns Whether it is too long; such a length may also be more than the calendar can count.
 */
function isTooLong({ months, days, milliseconds }: Length): boolean {
  // No month is shorter than 28 days, so this refuses nothing that is near enough.
  return months * 28 + days + milliseconds / DAY_MS > MOST_DAYS;
}

function minutes(time: Temporal.PlainDateTime | Temporal.ZonedDateTime): string {
  return time.toPlainTime().toString({ smallestUnit: 'minute' });
}

/**
 * Finds the moment at which the clock in a zone shows a time. One that a clock change skips moves forward by as much
 * as the clocks do; of one that comes twice it is the first that is still ahead.
 *
 * @param wall The date and time the clock shows.
 * @param zone The time zone.
 * @param now The moment from which on it is ahead.
 * @param isStart Whether it is not the moment that is meant, but the one from which the rest of a length is counted.
 * @returns The moment, with a note about the clock change if there is one.
 */
function momentOf(wall: Temporal.PlainDateTime, zone: string, now: number, isStart: boolean = false): Moment {
  const earlier = wall.toZonedDateTime(zone, { disambiguation: 'earlier' });
  const later = wall.toZonedDateTime(zone, { disambiguation: 'later' });
  if (earlier.epochMilliseconds === later.epochMilliseconds) return { at: later.epochMilliseconds };
  // The rest of a length may lead to another day, so "that day" would be the wrong one.
  const day = isStart ? `on ${wall.day} ${wall.toLocaleString('en-GB', { month: 'long' })}` : 'that day';
  const took = isStart ? 'counted the rest from' : 'took';
  if (!later.toPlainDateTime().equals(wall)) {
    const note = `The clocks change and skip ${minutes(wall)} ${day}, so I ${took} ${minutes(later)}.`;
    return { at: later.epochMilliseconds, note };
  }
  const first = earlier.epochMilliseconds > now;
  return {
    at: (first ? earlier : later).epochMilliseconds,
    note: `The clocks change and ${minutes(wall)} comes twice ${day}. I ${took} the ${first ? 'first' : 'second'} one.`,
  };
}

/**
 * The moment after a length of time. Days and months keep the time on the clock; hours are counted as they pass.
 *
 * @param length The length, which is not too long.
 * @param options What it is counted from.
 * @returns The moment.
 */
function after({ months, days, milliseconds }: Length, { now, zone }: WhenOptions): Moment {
  if (!months && !days) return { at: now + milliseconds };
  const day = momentOf(inZone(now, zone).toPlainDateTime().add({ months, days }), zone, now, milliseconds > 0);
  return { ...day, at: day.at + milliseconds };
}

/**
 * The date a day and a month mean when no year is said: the next one there is, today included.
 *
 * @param today The day it is.
 * @param month The month.
 * @param day The day of the month.
 * @returns The date.
 */
function nextDate(today: Temporal.PlainDate, month: number, day: number): Temporal.PlainDate {
  for (let year = today.year; ; year++) {
    if (!dateExists(month, day, year)) continue;
    const date = new Temporal.PlainDate(year, month, day);
    if (Temporal.PlainDate.compare(date, today) >= 0) return date;
  }
}

function dateOf(day: Exclude<Day, { kind: 'weekday' }>, today: Temporal.PlainDate): Temporal.PlainDate {
  if (day.kind === 'ahead') return today.add({ months: day.months, days: day.days });
  const { year, month, day: ofMonth } = day;
  return year === undefined ? nextDate(today, month, ofMonth) : new Temporal.PlainDate(year, month, ofMonth);
}

/** Whether a day is today, called so and not by its date. */
function isToday(day: Day | undefined): boolean {
  return day?.kind === 'ahead' && day.months === 0 && day.days === 0;
}

/**
 * The dates a reading may mean, the likeliest first.
 *
 * @param reading What was read.
 * @param today The day it is where it was written.
 * @returns The dates, or why the weekday in it is wrong.
 */
function datesOf({ day, weekday, part, next }: Reading, today: Temporal.PlainDate): Temporal.PlainDate[] | WhenProblem {
  if (day) {
    const date = dateOf(day, today);
    if (weekday && date.dayOfWeek !== weekday) {
      const name = date.toLocaleString('en-GB', { weekday: 'long' });
      return { problem: `${date.toString()} is a ${name}. Please check the day or the date.` };
    }
    // At one in the morning, "tonight at 2" belongs to the night that began yesterday.
    return part === 'night' && isToday(day) ? [date.subtract({ days: 1 }), date] : [date];
  }
  if (weekday) {
    const ahead = (weekday - today.dayOfWeek + 7) % 7 || (next ? 7 : 0);
    // The night of a weekday goes on after its midnight, just as "tonight" does.
    const wasYesterday = ahead === 6 && !next;
    const offers = [...(wasYesterday ? [-1] : []), ahead, ahead + 7];
    return offers.map((days: number): Temporal.PlainDate => today.add({ days }));
  }
  return [-1, 0, 1, 2].map((days: number): Temporal.PlainDate => today.add({ days }));
}

/**
 * Finds the moment a day and a time mean: the first of those they may mean that is still ahead.
 *
 * @param reading What was read.
 * @param options What it is read against.
 * @returns The moment, or why there is none.
 */
function resolve(reading: Reading, options: WhenOptions): Moment | WhenProblem {
  const { now, zone } = options;
  const { clock, part, day, weekday } = reading;
  if (day?.kind === 'ahead' && isTooLong({ ...day, milliseconds: 0 })) return { problem: TOO_FAR };
  const hour = hourOf(clock, part);
  if (hour === undefined) return { problem: CONTRADICTION };
  const dates = datesOf(reading, inZone(now, zone).toPlainDate());
  if ('problem' in dates) return dates;
  const { minute = 0, second = 0, millisecond = 0 } = clock ?? {};
  // "Friday midnight" is where Friday begins, and where it ends once it has begun.
  const eitherMidnight = clock?.midnight && !part && (day ?? weekday) !== undefined;
  for (const date of dates) {
    for (const hours of eitherMidnight ? [0, 24] : [hour]) {
      const wall = date
        .add({ days: Math.floor(hours / 24) })
        .toPlainDateTime({ hour: hours % 24, minute, second, millisecond });
      const moment = momentOf(wall, clock?.offset ?? zone, now);
      if (moment.at <= now) continue;
      if (!eitherMidnight || moment.note) return moment;
      const name = date.toLocaleString('en-GB', { weekday: 'long' });
      return { ...moment, note: `I took midnight as the ${hours ? 'end' : 'start'} of ${name}.` };
    }
  }
  return !clock && part === 'night' && isToday(day) ? tonightIsOver(options) : { problem: PAST };
}

/**
 * Reads when someone means: a length of time such as `20m` or `in 2 hours`, or a day, a time or both, such as
 * `tomorrow at 9:30am`, `friday 18:00` or `2026-12-31 23:59`. A day without a time means 9:00.
 *
 * @param text What they typed.
 * @param options The moment they typed it and their time zone.
 * @returns The moment, which is ahead and at most two years away, or a sentence that says what works.
 */
export function parseWhen(text: string, options: WhenOptions): Moment | WhenProblem {
  const tidied = tidy(text);
  if (OVER.test(tidied)) return { problem: PAST };
  const read = readTime(tidied);
  if (read === undefined || typeof read === 'string') return unreadable(read, options);
  let moment: Moment | WhenProblem;
  if ('milliseconds' in read) {
    if (isTooLong(read)) return { problem: TOO_FAR };
    moment = after(read, options);
  } else {
    moment = resolve(read, options);
  }
  if ('problem' in moment) return moment;
  if (moment.at <= options.now) return { problem: PAST };
  const furthest = inZone(options.now, options.zone).add({ years: MOST_YEARS }).epochMilliseconds;
  return moment.at > furthest ? { problem: TOO_FAR } : moment;
}
