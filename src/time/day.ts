import type { Read } from './clock';
import { readLength } from './length';

/** A day as it was written, before it is known which one it is. */
export type Day =
  | {
      /** A date of the calendar. */
      kind: 'date';
      /** The year; without one the next such date is meant. */
      year?: number;
      /** The month, 1 to 12. */
      month: number;
      /** The day of the month. */
      day: number;
    }
  | {
      /** A day of the week. */
      kind: 'weekday';
      /** Which one: 1 is Monday, 7 is Sunday. */
      weekday: number;
    }
  | {
      /** A day counted from today. */
      kind: 'ahead';
      /** Months from today. */
      months: number;
      /** Days from today. */
      days: number;
    };

/** Why something that looks like a date is none. */
export type DateProblem = 'ambiguous' | 'impossible';

const MONTHS: readonly string[] = [
  'jan(?:uary)?',
  'feb(?:ruary)?',
  'mar(?:ch)?',
  'apr(?:il)?',
  'may',
  'june?',
  'july?',
  'aug(?:ust)?',
  'sept?(?:ember)?',
  'oct(?:ober)?',
  'nov(?:ember)?',
  'dec(?:ember)?',
];

const WEEKDAYS: readonly string[] = [
  'mon(?:day)?',
  'tue(?:s(?:day)?)?',
  'wed(?:s|nesday)?',
  'thu(?:rs?(?:day)?)?',
  'fri(?:day)?',
  'sat(?:urday)?',
  'sun(?:day)?',
];

const MONTH = MONTHS.join('|');
const YEAR = '(?:[ -](?<year>\\d{4}))?(?= |$)';
const DAY_THEN_MONTH = new RegExp(`^(?<day>\\d{1,2})(?:st|nd|rd|th|\\.)?[ -]?(?:of )?(?<month>${MONTH})${YEAR}`);
const MONTH_THEN_DAY = new RegExp(`^(?<month>${MONTH})[ -]?(?<day>\\d{1,2})(?:st|nd|rd|th)?${YEAR}`);
const WEEKDAY = new RegExp(`^(${WEEKDAYS.join('|')})(?= |$)`);

const YEAR_FIRST = /^(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?= |$)/;
/** `31.12.`, `31. 12. 2026`, `31.12.26`: with the last dot or a year it can only be day and month. */
const DOTTED = /^(\d{1,2})\. ?(\d{1,2})\.(?: ?(\d{4})|(\d{2}))?(?= |$)/;
/** `31.12` or `18.30`. */
const DOTTED_PAIR = /^(\d{1,2})\.(\d{1,2})(?= |$)/;
/** `31/12`, `12/31/2026`, `31-12-2026`. */
const SLASHED = /^(\d{1,2})([-/])(\d{1,2})(?:\2(\d{4}|\d{2}))?(?= |$)/;

const TODAY = /^today(?= |$)/;
const TOMORROW = /^(day after )?(?:tomorrow|tomorow|tommorow|tommorrow|tmrw?)(?= |$)/;
const NEXT_WEEK_OR_MONTH = /^next (week|month)(?= |$)/;
const LENGTH_AHEAD = /^((?:\d{1,9}|[a-z]+) ?(?:d|days?|w|weeks?|months?))(?: from (?:now|today))?(?= |$)/;

/**
 * Whether the calendar has a date.
 *
 * @param month The month, any number.
 * @param day The day, any number.
 * @param year The year; without one it is enough that some years have the date, as they do 29 February.
 * @returns Whether it exists.
 */
export function dateExists(month: number, day: number, year: number = 2000): boolean {
  return month >= 1 && month <= 12 && day >= 1 && day <= new Temporal.PlainYearMonth(year, month).daysInMonth;
}

/** The year two digits stand for: 27 is 2027. */
function fullYear(digits: string | undefined): number | undefined {
  if (digits === undefined) return undefined;
  return digits.length === 2 ? 2000 + Number(digits) : Number(digits);
}

function dateRead(
  size: number,
  month: number,
  day: number,
  year: number | undefined,
): Read<Day | DateProblem> {
  if (!dateExists(month, day, year)) return { value: 'impossible', size };
  return { value: year === undefined ? { kind: 'date', month, day } : { kind: 'date', year, month, day }, size };
}

/**
 * Reads two numbers with a dot between them and nothing after: a day and a month, or the hour and minutes of a time.
 *
 * @param match What {@link DOTTED_PAIR} found.
 * @returns The date, or that it reads two ways; undefined when it is no date.
 */
function readDottedPair([written, first = '', second = '']: RegExpExecArray): Read<Day | DateProblem> | undefined {
  const [day, month] = [Number(first), Number(second)];
  if (!dateExists(month, day)) return undefined;
  const isTime = second.length === 2 && day < 24;
  const isMonthFirst = day !== month && dateExists(day, month);
  if (isTime || isMonthFirst) return { value: 'ambiguous', size: written.length };
  return dateRead(written.length, month, day, undefined);
}

/**
 * Reads a date with slashes or hyphens, which some write with the day first and some with the month first.
 *
 * @param match What {@link SLASHED} found.
 * @returns The date if there is only one way to read it.
 */
function readSlashed([written, first, separator, second, yearText]: RegExpExecArray): Read<Day | DateProblem> {
  const size = written.length;
  const [a, b, year] = [Number(first), Number(second), fullYear(yearText)];
  const dayFirst = dateExists(b, a, year);
  const monthFirst = dateExists(a, b, year);
  // 26-12-27 may also begin with the year.
  const yearFirst = separator === '-' && yearText?.length === 2;
  if ((dayFirst || monthFirst) && yearFirst) return { value: 'ambiguous', size };
  if (dayFirst && monthFirst && a !== b) return { value: 'ambiguous', size };
  return dayFirst ? dateRead(size, b, a, year) : dateRead(size, a, b, year);
}

function readDate(text: string): Read<Day | DateProblem> | undefined {
  const yearFirst = YEAR_FIRST.exec(text);
  if (yearFirst) {
    const [written, year, , month, day] = yearFirst;
    return dateRead(written.length, Number(month), Number(day), Number(year));
  }
  const named = DAY_THEN_MONTH.exec(text) ?? MONTH_THEN_DAY.exec(text);
  if (named?.groups) {
    const { month = '', day, year } = named.groups;
    const index = MONTHS.findIndex((name: string): boolean => new RegExp(`^(?:${name})$`).test(month));
    return dateRead(named[0].length, index + 1, Number(day), fullYear(year));
  }
  const dotted = DOTTED.exec(text);
  if (dotted) {
    const [written, day, month, year, shortYear] = dotted;
    return dateRead(written.length, Number(month), Number(day), fullYear(year ?? shortYear));
  }
  const pair = DOTTED_PAIR.exec(text);
  if (pair) return readDottedPair(pair);
  const slashed = SLASHED.exec(text);
  return slashed ? readSlashed(slashed) : undefined;
}

function readAhead(text: string): Read<Day> | undefined {
  const today = TODAY.exec(text);
  if (today) return { value: { kind: 'ahead', months: 0, days: 0 }, size: today[0].length };
  const tomorrow = TOMORROW.exec(text);
  if (tomorrow) return { value: { kind: 'ahead', months: 0, days: tomorrow[1] ? 2 : 1 }, size: tomorrow[0].length };
  const next = NEXT_WEEK_OR_MONTH.exec(text);
  if (next) {
    const [months, days] = next[1] === 'month' ? [1, 0] : [0, 7];
    return { value: { kind: 'ahead', months, days }, size: next[0].length };
  }
  const ahead = LENGTH_AHEAD.exec(text);
  const length = ahead?.[1] ? readLength(ahead[1]) : undefined;
  // Half a day is a length of time, but no day.
  if (!ahead || !length || length.milliseconds > 0) return undefined;
  return { value: { kind: 'ahead', months: length.months, days: length.days }, size: ahead[0].length };
}

/**
 * Reads a day at the start of a text.
 *
 * @param text The text in small letters, with single spaces.
 * @returns The day, or why the date there cannot be used; undefined when the text starts with something else.
 */
export function readDay(text: string): Read<Day | DateProblem> | undefined {
  const weekday = WEEKDAY.exec(text);
  if (weekday) {
    const index = WEEKDAYS.findIndex((name: string): boolean => new RegExp(`^(?:${name})$`).test(weekday[1] ?? ''));
    return { value: { kind: 'weekday', weekday: index + 1 }, size: weekday[0].length };
  }
  return readAhead(text) ?? readDate(text);
}
