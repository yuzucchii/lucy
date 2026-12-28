import { OPEN_NAMES, PLACES } from './places';
import { COMMON_ZONES, RENAMED_ZONES, SHORT_NAMES } from './zoneNames';

/** A distance from UTC as people write it: `UTC+2`, `gmt -3:30`, `+0530`, `-5`. */
const OFFSET = /^(?:utc|gmt)? ?([+-]) ?(\d{1,2})(?::?([0-5]\d))?$/i;

/** The clocks furthest behind and ahead of UTC that are in use anywhere, in minutes. */
const FURTHEST_BEHIND = -12 * 60;
const FURTHEST_AHEAD = 14 * 60;

/**
 * The form in which names are compared: `São Paulo`, `sao_paulo` and `SAO-PAULO` are the same.
 *
 * @param name A name of a zone or a city.
 * @returns Its words in small letters without accents, with one space between them.
 */
function plain(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function currentName(zone: string): string {
  return RENAMED_ZONES.get(zone) ?? zone;
}

/** Every zone with a place in its name, under the name in use today, in alphabetical order. */
const ZONES: readonly string[] = [...new Set(Intl.supportedValuesOf('timeZone').map(currentName))].sort();

/**
 * The zones by everything they may be called: the whole name and each end of it, so that `America/Indiana/Knox` is
 * also `Indiana/Knox` and `Knox`; the same for the old names; and the places that have them.
 *
 * @returns The zones of each name. A name with more than one is ambiguous.
 */
function zonesByName(): ReadonlyMap<string, ReadonlySet<string>> {
  const byName = new Map<string, Set<string>>();
  const add = (name: string, zone: string): void => {
    const key = plain(name);
    byName.set(key, (byName.get(key) ?? new Set<string>()).add(zone));
  };
  for (const name of [...ZONES, ...RENAMED_ZONES.keys()]) {
    const parts = name.split('/');
    for (let start = 0; start < parts.length; start++) add(parts.slice(start).join(' '), currentName(name));
  }
  for (const [zone, places] of PLACES) for (const place of places) add(place, zone);
  for (const [name, zones] of OPEN_NAMES) for (const zone of zones) add(name, zone);
  return byName;
}

const ZONES_BY_NAME = zonesByName();

/**
 * Reads a fixed distance from UTC.
 *
 * @param text What someone typed, such as `UTC+2`, `+05:30` or `-5`.
 * @returns It as Temporal takes it, such as `+02:00`; undefined when it is none, or one that no clock on earth has.
 */
export function readOffset(text: string): string | undefined {
  const match = OFFSET.exec(text.trim().replace('\u2212', '-'));
  if (!match) return undefined;
  const [, sign = '+', hours = '', minutes = '00'] = match;
  const distance = Number(`${sign}1`) * (Number(hours) * 60 + Number(minutes));
  if (distance < FURTHEST_BEHIND || distance > FURTHEST_AHEAD) return undefined;
  return `${sign}${hours.padStart(2, '0')}:${minutes}`;
}

/**
 * The zone that has this as one of its other names in the time zone database, such as `Japan` or `US/Pacific`.
 *
 * @param text What someone typed.
 * @returns The zone, or undefined when neither Temporal nor `Intl` has it.
 */
function findAlias(text: string): string | undefined {
  const name = text.trim().replace(/\s+/g, '_');
  // Temporal would also take an offset, also one that readOffset refuses.
  if (!/^[a-z]/i.test(name)) return undefined;
  try {
    // Temporal knows the names of the database only. Intl alone would also take the old three-letter names of Java.
    const { timeZoneId } = new Temporal.ZonedDateTime(0n, name);
    return currentName(new Intl.DateTimeFormat('en', { timeZone: timeZoneId }).resolvedOptions().timeZone);
  } catch (error) {
    if (error instanceof RangeError) return undefined;
    throw error;
  }
}

/**
 * Finds the time zone someone means, however they write it: `Europe/Berlin`, `berlin`, `Munich`, `CET`, `UTC+2`.
 *
 * @param text What they typed.
 * @returns Its name, or a fixed offset such as `+02:00`; Temporal and `Intl` take both. Undefined when there is no such
 *   zone, or more than one.
 */
export function findTimeZone(text: string): string | undefined {
  const offset = readOffset(text);
  if (offset) return offset;
  const name = plain(text);
  const short = SHORT_NAMES.get(name.replace(/(?: standard| daylight)? time$/, ''));
  if (short) return short;
  const zones = ZONES_BY_NAME.get(name);
  if (zones) return zones.size === 1 ? [...zones][0] : undefined;
  return findAlias(text);
}

/**
 * The time zones that fit what someone has typed so far, for autocomplete.
 *
 * @param text What they typed; the most common zones are suggested when it is empty.
 * @param limit The most to suggest.
 * @returns Names that {@link findTimeZone} finds: first what the text already names, then those with a word that starts
 *   with it, then those that contain it.
 */
export function suggestTimeZones(text: string, limit: number): string[] {
  const typed = plain(text);
  const exact = findTimeZone(text);
  const found = new Set<string>(exact ? [exact] : ZONES_BY_NAME.get(typed));
  if (typed) {
    const names = [...ZONES_BY_NAME].filter(([name]: [string, ReadonlySet<string>]): boolean => name.includes(typed));
    const starting = names.filter(([name]: [string, ReadonlySet<string>]): boolean => ` ${name}`.includes(` ${typed}`));
    for (const [, zones] of [...starting, ...names]) for (const zone of zones) found.add(zone);
  } else if (!text.trim()) {
    for (const zone of COMMON_ZONES) found.add(zone);
  }
  return [...found].slice(0, Math.max(0, limit));
}

/**
 * A moment as the clock and the calendar in a zone show it.
 *
 * @param at The moment, in milliseconds since 1970.
 * @param zone The time zone, as {@link findTimeZone} gives it.
 * @returns The date and time there.
 */
export function inZone(at: number, zone: string): Temporal.ZonedDateTime {
  return Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(zone);
}

/**
 * Says a moment in full, for the model's prompt.
 *
 * @param at The moment, in milliseconds since 1970.
 * @param zone The time zone, as {@link findTimeZone} gives it.
 * @returns Such as `Saturday, 26 December 2026, 21:40 (Europe/Berlin)`.
 */
export function localTime(at: number, zone: string): string {
  const local = inZone(at, zone);
  const date = local.toPlainDate();
  const weekday = date.toLocaleString('en-GB', { weekday: 'long' });
  const month = date.toLocaleString('en-GB', { month: 'long' });
  const time = local.toPlainTime().toString({ smallestUnit: 'minute' });
  return `${weekday}, ${date.day} ${month} ${date.year}, ${time} (${zone})`;
}

/**
 * The day it is in a zone.
 *
 * @param at The moment, in milliseconds since 1970.
 * @param zone The time zone, as {@link findTimeZone} gives it.
 * @returns The date as `YYYY-MM-DD`.
 */
export function dayOf(at: number, zone: string): string {
  return inZone(at, zone).toPlainDate().toString();
}

/**
 * When the next day begins in a zone. Where a clock change skips midnight, that is the first moment after it.
 *
 * @param at The moment, in milliseconds since 1970.
 * @param zone The time zone, as {@link findTimeZone} gives it.
 * @returns The start of the next day, in milliseconds since 1970.
 */
export function nextMidnight(at: number, zone: string): number {
  return inZone(at, zone).toPlainDate().add({ days: 1 }).toZonedDateTime(zone).epochMilliseconds;
}
