import { type Clock, type DayPart, DAY_PARTS, type Read, readClock } from './clock';
import { type DateProblem, type Day, readDay } from './day';
import { type Length, readLength } from './length';

/** What a text says about a day and a time, before it is known which moment that is. */
export interface Reading {
  /** The day, if one is named. */
  day?: Exclude<Day, { kind: 'weekday' }>;
  /** The day of the week, 1 to 7, if one is named; it may come with a date. */
  weekday?: number;
  /** The time, if one is named. */
  clock?: Clock;
  /** The part of the day, if one is named. */
  part?: DayPart;
  /** Whether it says "next", which on a Friday makes "next friday" the one in a week. */
  next: boolean;
}

/** A time with a dot, such as `18.10`, which may also be a date. */
const DOTTED_TIME = /^\d{1,2}\.\d{2}(?= |$)/;

/** Longer than anything somebody types to name a time. */
const LONGEST = 100;

const FILLER = /^(?:in|at|on|the|next|this|and)(?= |$)/;
const PART = new RegExp(`^(?:tonight|${DAY_PARTS.join('|')})(?= |$)`);

/**
 * Brings a text into the one form the readers know: small letters, single spaces, no commas, `am` for `a.m.`.
 *
 * @param text What someone typed.
 * @returns The text in that form; empty when it is too long to be a time.
 */
export function tidy(text: string): string {
  if (text.length > LONGEST) return '';
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[,\s]+/g, ' ')
    .replace(/(?<=[\d ])([ap])\.m\b\.?/g, '$1m')
    .replace(/(?<=[a-z])\.(?= |$)/g, '')
    .replace(/(?<=(?:^| )\d{4}-\d{2}-\d{2})t(?=\d)/, ' ')
    .replace(/[!?]+$/, '')
    .trim();
}

function readPart(text: string): Read<{ part: DayPart; today: boolean }> | undefined {
  const match = PART.exec(text);
  if (!match) return undefined;
  const [written] = match;
  if (written === 'tonight') return { value: { part: 'night', today: true }, size: written.length };
  const part = DAY_PARTS.find((name: DayPart): boolean => name === written);
  return part ? { value: { part, today: false }, size: written.length } : undefined;
}

/**
 * Reads which day and time a text names, in any order. Every word has to be understood.
 *
 * @param text The text as {@link tidy} gives it.
 * @param dotsAreTimes Whether `18.10` is a time; otherwise it is a date if it can be one.
 * @returns What it names, why its date cannot be used, or undefined when it is no day or time.
 */
function readWords(text: string, dotsAreTimes: boolean): Reading | DateProblem | undefined {
  const reading: Reading = { next: false };
  let rest = text;
  let filler = '';
  let atBefore = false;
  while (rest) {
    const dotted = dotsAreTimes && DOTTED_TIME.test(rest) ? readClock(rest) : undefined;
    const day = dotted ? undefined : readDay(rest);
    const part = dotted || day ? undefined : readPart(rest);
    const clock = day || part ? undefined : (dotted ?? readClock(rest));
    let size = 0;
    if (day) {
      if (typeof day.value === 'string') return day.value;
      if (day.value.kind === 'weekday') {
        if (reading.weekday) return undefined;
        reading.weekday = day.value.weekday;
      } else {
        if (reading.day) return undefined;
        reading.day = day.value;
      }
      size = day.size;
    } else if (part) {
      if (reading.part) return undefined;
      reading.part = part.value.part;
      if (part.value.today || filler === 'this') {
        if (reading.day) return undefined;
        reading.day = { kind: 'ahead', months: 0, days: 0 };
      }
      size = part.size;
    } else if (clock) {
      if (reading.clock) return undefined;
      reading.clock = clock.value;
      atBefore = filler === 'at';
      size = clock.size;
    }
    filler = size ? '' : (FILLER.exec(rest)?.[0] ?? '');
    size ||= filler.length;
    if (!size) return undefined;
    if (filler === 'next') reading.next = true;
    rest = rest.slice(size).trimStart();
  }
  const { day, weekday, clock, part } = reading;
  const hasDay = day !== undefined || weekday !== undefined;
  if (!hasDay && !clock && !part) return undefined;
  // "5" alone may be minutes as well as an hour.
  if (clock?.bare && !hasDay && !part && !atBefore) return undefined;
  // A day counted from today is one in the person's own zone, not in the one of the offset.
  if (clock?.offset && !(day?.kind === 'date' && day.year !== undefined)) return undefined;
  if (weekday && day?.kind === 'ahead') return undefined;
  return reading;
}

function readDayAndTime(text: string): Reading | DateProblem | undefined {
  const reading = readWords(text, false);
  if (reading !== 'ambiguous') return reading;
  // Next to a day or before "pm", `18.10` is no second date. A weekday leaves it open: people add one to a date.
  const withTime = readWords(text, true);
  return typeof withTime === 'object' && (withTime.day || withTime.clock?.certain) ? withTime : 'ambiguous';
}

/**
 * Reads a length of time, or which day and time a text names. A full stop at its end is left out if the text cannot be
 * read with it: that of `31.12.` belongs to the date.
 *
 * @param text The text as {@link tidy} gives it.
 * @returns What it says, why its date cannot be used, or undefined when it is nothing of the kind.
 */
export function readTime(text: string): Length | Reading | DateProblem | undefined {
  const length = readLength(text.replace(/^(?:(?:in|after|the|next) )+/, '').replace(/ (?:from now|later)$/, ''));
  const read = length ?? readDayAndTime(text);
  if (typeof read === 'object' || !text.endsWith('.')) return read;
  return readTime(text.replace(/[ .!?]+$/, '')) ?? read;
}
