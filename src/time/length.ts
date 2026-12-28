/** A length of time. Days and months are kept apart from hours: with a clock change a day is not 24 hours. */
export interface Length {
  /** Calendar months. */
  months: number;
  /** Calendar days. */
  days: number;
  /** The rest, in milliseconds. */
  milliseconds: number;
}

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The units people write, by the pattern of their names; how much one of each is. */
const UNITS: readonly (readonly [name: RegExp, one: Partial<Length>])[] = [
  [/^s(?:ecs?|econds?)?$/, { milliseconds: SECOND }],
  [/^m(?:ins?|inutes?)?$/, { milliseconds: MINUTE }],
  [/^h(?:rs?|ours?)?$/, { milliseconds: HOUR }],
  [/^d(?:ays?)?$/, { days: 1 }],
  [/^w(?:ks?|eeks?)?$/, { days: 7 }],
  [/^mo(?:s|nths?)?$/, { months: 1 }],
  [/^y(?:rs?|ears?)?$/, { months: 12 }],
];

/** The amounts people write as words. */
const AMOUNTS: ReadonlyMap<string, number> = new Map([
  ['a', 1],
  ['an', 1],
  ['one', 1],
  ['two', 2],
  ['a couple of', 2],
  ['three', 3],
  ['four', 4],
  ['five', 5],
  ['six', 6],
  ['seven', 7],
  ['eight', 8],
  ['nine', 9],
  ['ten', 10],
  ['eleven', 11],
  ['twelve', 12],
  ['fifteen', 15],
  ['twenty', 20],
  ['thirty', 30],
  ['half', 0.5],
  ['half a', 0.5],
  ['half an', 0.5],
  ['a half', 0.5],
  ['quarter', 0.25],
  ['a quarter', 0.25],
  ['quarter of an', 0.25],
  ['a quarter of an', 0.25],
]);

const WORDS = [...AMOUNTS.keys()].sort((a: string, b: string): number => b.length - a.length).join('|');

/** One amount with its unit at the start of a text: `2h`, `30 minutes`, `an hour and a half`, `2 and a half days`. */
const PIECE = new RegExp(
  `^(?:and )?(?:(?<digits>\\d{1,9}(?:\\.\\d{1,9})?) ?|(?<word>${WORDS}) )(?<halfBefore>and a half )?` +
    '(?<unit>[a-z]+)(?<halfAfter> and a half(?= and |$))?(?![a-z])',
);

/** The minutes after hours, without their unit: the 30 of `2h30`. */
const BARE_MINUTES = /^(?:and )?([0-5]?\d)$/;

/**
 * Adds an amount of a unit to a length.
 *
 * @param length What there is so far.
 * @param amount How many.
 * @param one How much one of them is.
 * @returns The sum, or undefined for a part of a month, which is no certain length.
 */
function plus(length: Length, amount: number, one: Partial<Length>): Length | undefined {
  const months = amount * (one.months ?? 0);
  if (!Number.isInteger(months)) return undefined;
  const days = amount * (one.days ?? 0);
  const milliseconds = (days % 1) * DAY + amount * (one.milliseconds ?? 0);
  return {
    months: length.months + months,
    days: length.days + Math.trunc(days),
    milliseconds: length.milliseconds + Math.round(milliseconds),
  };
}

/**
 * Reads a length of time, such as `20m`, `2h30`, `2 hours and 30 minutes`, `half an hour` or `3 days`.
 *
 * @param text The text in small letters, with single spaces.
 * @returns The length, or undefined when the text is anything else or more than that.
 */
export function readLength(text: string): Length | undefined {
  let length: Length = { months: 0, days: 0, milliseconds: 0 };
  let rest = text;
  let afterHours = false;
  do {
    const minutes = afterHours ? BARE_MINUTES.exec(rest)?.[1] : undefined;
    if (minutes) return plus(length, Number(minutes), { milliseconds: MINUTE });
    const match = PIECE.exec(rest);
    if (!match?.groups) return undefined;
    const { digits, word = '', halfBefore, unit = '', halfAfter } = match.groups;
    const one = UNITS.find(([name]: readonly [RegExp, Partial<Length>]): boolean => name.test(unit))?.[1];
    const amount = digits ? Number(digits) : AMOUNTS.get(word);
    if (!one || amount === undefined) return undefined;
    const sum = plus(length, amount + (halfBefore ? 0.5 : 0) + (halfAfter ? 0.5 : 0), one);
    if (!sum) return undefined;
    length = sum;
    afterHours = one.milliseconds === HOUR;
    rest = rest.slice(match[0].length).trimStart();
  } while (rest);
  return length;
}
