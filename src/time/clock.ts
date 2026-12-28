import { readOffset } from './zone';

/** A time of day as it was written. */
export interface Clock {
  /** The hour, 0 to 24; 24:00 is the end of the day. */
  hour: number;
  /** The minute. */
  minute: number;
  /** The second. */
  second: number;
  /** The millisecond. */
  millisecond: number;
  /** Whether the hour can only be meant as it is: with am or pm, or as noon or midnight. A plain 9 may be 21:00. */
  certain: boolean;
  /** Set when it was no more than a number, which is a time only next to a day or after "at". */
  bare?: true;
  /** Set when it was the word "midnight", which may be the start or the end of a day. */
  midnight?: true;
  /** Set when it names its own distance from UTC, such as `+02:00`. */
  offset?: string;
}

/** The parts of a day that have a name, each with the hour it stands for. */
export const DAY_PARTS = ['morning', 'afternoon', 'evening', 'night'] as const;

/** A part of a day that has a name. */
export type DayPart = (typeof DAY_PARTS)[number];

/** The hours of a part, counted from the midnight its day begins with: a night goes on after 24. */
interface PartHours {
  /** The hour that is meant when none is said. */
  usual: number;
  /** The first hour that belongs to it. */
  from: number;
  /** The first hour that no longer does. */
  until: number;
}

const PARTS: Readonly<Record<DayPart, PartHours>> = {
  morning: { usual: 9, from: 0, until: 12 },
  afternoon: { usual: 15, from: 12, until: 19 },
  evening: { usual: 19, from: 16, until: 25 },
  night: { usual: 20, from: 17, until: 29 },
};

/** The hour a day has when neither a time nor a part of it is said. */
const USUAL_HOUR = 9;

/** `9`, `9:30`, `18.30`, `6pm`, `23:59:30`, `23:59+02:00`, `23:59 utc`, each up to the next space. */
const CLOCK =
  /^(\d{1,2})(?:([:.])([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,9}))?)?)?(?: ?([ap])m| ?o'?clock| ?(z|utc|gmt|[+-]\d{2}(?::?\d{2})?))?(?= |$)/;

const NAMED = /^(?:(noon|midday)|midnight)(?= |$)/;

/** Something read at the start of a text, and how much of the text it took. */
export interface Read<T> {
  /** What it says. */
  value: T;
  /** The number of characters it is written with. */
  size: number;
}

/**
 * Reads a time of day at the start of a text.
 *
 * @param text The text in small letters, with single spaces.
 * @returns The time, or undefined when the text starts with something else or with a time no clock shows.
 */
export function readClock(text: string): Read<Clock> | undefined {
  const named = NAMED.exec(text);
  if (named) {
    const noon = named[1] !== undefined;
    const clock: Clock = { hour: noon ? 12 : 0, minute: 0, second: 0, millisecond: 0, certain: true };
    return { value: noon ? clock : { ...clock, midnight: true }, size: named[0].length };
  }
  const match = CLOCK.exec(text);
  if (!match) return undefined;
  const [written, digits, separator, minute = '0', second = '0', fraction = '', meridiem, offsetText] = match;
  let hour = Number(digits);
  if (meridiem) {
    if (hour < 1 || hour > 12) return undefined;
    hour = (hour % 12) + (meridiem === 'p' ? 12 : 0);
  }
  const clock: Clock = {
    hour,
    minute: Number(minute),
    second: Number(second),
    millisecond: Number(fraction.padEnd(3, '0').slice(0, 3)),
    certain: meridiem !== undefined,
  };
  if (hour > 24 || (hour === 24 && clock.minute + clock.second + clock.millisecond > 0)) return undefined;
  if (written === digits) clock.bare = true;
  if (offsetText) {
    const offset = /^[+-]/.test(offsetText) ? readOffset(offsetText) : '+00:00';
    // Seconds or minutes come first: "9+02" is no time anybody writes.
    if (!offset || !separator) return undefined;
    clock.offset = offset;
  }
  return { value: clock, size: written.length };
}

/**
 * The hour that is meant by a time and a part of the day together: 9 in the evening is 21, 1 at night is 25, which is
 * one o'clock on the day after.
 *
 * @param clock The time, if one was said.
 * @param part The part of the day, if one was said.
 * @returns The hour, counted from the midnight the day begins with; undefined when the two contradict each other.
 */
export function hourOf(clock: Clock | undefined, part: DayPart | undefined): number | undefined {
  if (!part) return clock ? clock.hour : USUAL_HOUR;
  const { usual, from, until } = PARTS[part];
  if (!clock) return usual;
  const { hour, certain } = clock;
  const twelveHours = !certain && hour >= 1 && hour <= 12;
  const meant = twelveHours ? [hour, (hour % 12) + 12, (hour % 12) + 24] : [hour, hour + 24];
  return meant.find((candidate: number): boolean => candidate >= from && candidate < until);
}
