import { describe, expect, test } from 'vitest';
import {
  dayOf,
  findTimeZone,
  localTime,
  nextMidnight,
  nextOccurrence,
  OPEN_NAMES,
  parseWhen,
  PLACES,
  type Repeat,
  repeatSchema,
  suggestTimeZones,
} from '../src/time';

/** Milliseconds of a moment written with its offset, so that every expectation can be checked by eye. */
const ms = (iso: string): number => Date.parse(iso);

const BERLIN = 'Europe/Berlin';
const NEW_YORK = 'America/New_York';
const KOLKATA = 'Asia/Kolkata';
const AUCKLAND = 'Pacific/Auckland';

/** What is typed, and the moment it means. */
type Meaning = readonly [text: string, expected: string];

function means(zone: string, now: string, meanings: readonly Meaning[]): void {
  test.each(meanings)(`"%s" is %s for someone in ${zone} at ${now}`, (text: string, expected: string): void => {
    expect(parseWhen(text, { now: ms(now), zone })).toEqual({ at: ms(expected) });
  });
}

/** What is typed, the moment it means, and a part of the note about it. */
type NotedMeaning = readonly [text: string, zone: string, now: string, expected: string, note: string];

describe('parseWhen', () => {
  // A Saturday evening.
  means(BERLIN, '2026-12-26T21:40:00+01:00', [
    ['20m', '2026-12-26T22:00:00+01:00'],
    ['90s', '2026-12-26T21:41:30+01:00'],
    ['2h30', '2026-12-27T00:10:00+01:00'],
    ['2h 30m', '2026-12-27T00:10:00+01:00'],
    ['1.5h', '2026-12-26T23:10:00+01:00'],
    ['in 2 hours and 30 minutes', '2026-12-27T00:10:00+01:00'],
    ['1 hour, 5 min', '2026-12-26T22:45:00+01:00'],
    ['half an hour', '2026-12-26T22:10:00+01:00'],
    ['in an hour and a half', '2026-12-26T23:10:00+01:00'],
    ['two and a half hours', '2026-12-27T00:10:00+01:00'],
    ['a quarter of an hour', '2026-12-26T21:55:00+01:00'],
    ['in a couple of hours', '2026-12-26T23:40:00+01:00'],
    ['ten minutes from now', '2026-12-26T21:50:00+01:00'],
    ['in 3 days', '2026-12-29T21:40:00+01:00'],
    ['in 1.5 days', '2026-12-28T09:40:00+01:00'],
    ['in a week', '2027-01-02T21:40:00+01:00'],
    ['1w2d', '2027-01-04T21:40:00+01:00'],
    ['in 2 months', '2027-02-26T21:40:00+01:00'],
    ['in 2 years', '2028-12-26T21:40:00+01:00'],
    ['tomorrow', '2026-12-27T09:00:00+01:00'],
    ['Tomorrow!', '2026-12-27T09:00:00+01:00'],
    ['tomorrow 9', '2026-12-27T09:00:00+01:00'],
    ['TOMORROW AT 9:30AM', '2026-12-27T09:30:00+01:00'],
    ['  tomorrow   at 9:30 p.m. ', '2026-12-27T21:30:00+01:00'],
    ['tomorrow noon', '2026-12-27T12:00:00+01:00'],
    ['tomorrow night', '2026-12-27T20:00:00+01:00'],
    ['tomorrow evening at 8', '2026-12-27T20:00:00+01:00'],
    ['tomorrow in the afternoon', '2026-12-27T15:00:00+01:00'],
    ['9 in the morning', '2026-12-27T09:00:00+01:00'],
    ['the day after tomorrow', '2026-12-28T09:00:00+01:00'],
    ['in 3 days at 18:00', '2026-12-29T18:00:00+01:00'],
    ['next week', '2027-01-02T09:00:00+01:00'],
    ['next month', '2027-01-26T09:00:00+01:00'],
    ['tonight at 11', '2026-12-26T23:00:00+01:00'],
    ['tonight 11:30', '2026-12-26T23:30:00+01:00'],
    ['tonight at 1', '2026-12-27T01:00:00+01:00'],
    ['tonight at midnight', '2026-12-27T00:00:00+01:00'],
    ['noon', '2026-12-27T12:00:00+01:00'],
    ['midnight', '2026-12-27T00:00:00+01:00'],
    ['24:00', '2026-12-27T00:00:00+01:00'],
    ['22:00', '2026-12-26T22:00:00+01:00'],
    ['18:30', '2026-12-27T18:30:00+01:00'],
    ['18.30', '2026-12-27T18:30:00+01:00'],
    ['6pm', '2026-12-27T18:00:00+01:00'],
    ['at 9', '2026-12-27T09:00:00+01:00'],
    ["9 o'clock", '2026-12-27T09:00:00+01:00'],
    ['12am', '2026-12-27T00:00:00+01:00'],
    ['12:30 pm', '2026-12-27T12:30:00+01:00'],
    ['this evening at 10', '2026-12-26T22:00:00+01:00'],
    ['evening', '2026-12-27T19:00:00+01:00'],
    ['friday', '2027-01-01T09:00:00+01:00'],
    ['next friday 18:00', '2027-01-01T18:00:00+01:00'],
    ['18:00 on friday', '2027-01-01T18:00:00+01:00'],
    ['fri. 7 pm', '2027-01-01T19:00:00+01:00'],
    ['monday morning', '2026-12-28T09:00:00+01:00'],
    ['friday night at 1am', '2027-01-02T01:00:00+01:00'],
    ['saturday', '2027-01-02T09:00:00+01:00'],
    ['saturday 22:00', '2026-12-26T22:00:00+01:00'],
    ['next saturday 22:00', '2027-01-02T22:00:00+01:00'],
    ['31 dec', '2026-12-31T09:00:00+01:00'],
    ['31st of December', '2026-12-31T09:00:00+01:00'],
    ['thursday, 31 dec, 20:00', '2026-12-31T20:00:00+01:00'],
    ['dec 31 at 23:59', '2026-12-31T23:59:00+01:00'],
    ['Dec 31st, 2027', '2027-12-31T09:00:00+01:00'],
    ['31.12. 9:00', '2026-12-31T09:00:00+01:00'],
    ['31. 12. 2026 9:00', '2026-12-31T09:00:00+01:00'],
    ['31.12.26', '2026-12-31T09:00:00+01:00'],
    ['31.12', '2026-12-31T09:00:00+01:00'],
    ['31/12', '2026-12-31T09:00:00+01:00'],
    ['12/31/2026 6pm', '2026-12-31T18:00:00+01:00'],
    ['3/3', '2027-03-03T09:00:00+01:00'],
    ['3.4.', '2027-04-03T09:00:00+02:00'],
    ['25 dec', '2027-12-25T09:00:00+01:00'],
    ['2026-12-31', '2026-12-31T09:00:00+01:00'],
    ['2026-12-31 23:59', '2026-12-31T23:59:00+01:00'],
    ['2026-12-31T23:59', '2026-12-31T23:59:00+01:00'],
    ['2026-12-31T23:59:30', '2026-12-31T23:59:30+01:00'],
    ['2026-12-31T23:59Z', '2026-12-31T23:59:00Z'],
    ['2026-12-31T23:59:00.250Z', '2026-12-31T23:59:00.250Z'],
    ['2026-12-31T23:59+05:30', '2026-12-31T23:59:00+05:30'],
    ['2026-12-31 23:59 -0800', '2026-12-31T23:59:00-08:00'],
    ['2026-12-31 24:00', '2027-01-01T00:00:00+01:00'],
    ['29 feb', '2028-02-29T09:00:00+01:00'],
    ['tomorrow afternoon at 6', '2026-12-27T18:00:00+01:00'],
    ['tomorrow evening at 5', '2026-12-27T17:00:00+01:00'],
    // A time with a dot, which could be a date if no day were named.
    ['tomorrow 18.10', '2026-12-27T18:10:00+01:00'],
    ['18.10 tomorrow', '2026-12-27T18:10:00+01:00'],
    ['31 dec 18.10', '2026-12-31T18:10:00+01:00'],
    ['18.10 on friday, 1 jan', '2027-01-01T18:10:00+01:00'],
    ['31.12. 10.10', '2026-12-31T10:10:00+01:00'],
    ['10.10 31.12', '2026-12-31T10:10:00+01:00'],
    ['in 3 days at 9.10', '2026-12-29T09:10:00+01:00'],
    ['2026-12-31 18.10 utc', '2026-12-31T18:10:00Z'],
    ['tonight at 11.11', '2026-12-26T23:11:00+01:00'],
    ['11.11 tonight', '2026-12-26T23:11:00+01:00'],
    ['9.10 pm', '2026-12-27T21:10:00+01:00'],
    ['friday 9.10 pm', '2027-01-01T21:10:00+01:00'],
    // A full stop at the end, which only a date keeps.
    ['tomorrow at 18:30.', '2026-12-27T18:30:00+01:00'],
    ['at 9.', '2026-12-27T09:00:00+01:00'],
    ['31 dec 2026.', '2026-12-31T09:00:00+01:00'],
    ['31.12.', '2026-12-31T09:00:00+01:00'],
    ['31. 12.', '2026-12-31T09:00:00+01:00'],
    ['31.12.2026.', '2026-12-31T09:00:00+01:00'],
    ['2026-12-31 23:59.', '2026-12-31T23:59:00+01:00'],
    ['18.30.', '2026-12-27T18:30:00+01:00'],
    ['tomorrow at 18.10.', '2026-12-27T18:10:00+01:00'],
    ['2h30.', '2026-12-27T00:10:00+01:00'],
    ['tomorrow at 18:30...', '2026-12-27T18:30:00+01:00'],
    ['tomorrow at 18:30!.', '2026-12-27T18:30:00+01:00'],
  ]);

  // Half past midnight on a Saturday, when Friday night is not over yet.
  means(BERLIN, '2026-12-26T00:30:00+01:00', [
    ['friday night at 1', '2026-12-26T01:00:00+01:00'],
    ['friday evening at 0:45', '2026-12-26T00:45:00+01:00'],
    ['1 at night', '2026-12-26T01:00:00+01:00'],
    ['friday evening at 0:15', '2027-01-02T00:15:00+01:00'],
    ['next friday night at 1', '2027-01-02T01:00:00+01:00'],
    ['friday night at 11', '2027-01-01T23:00:00+01:00'],
    ['friday', '2027-01-01T09:00:00+01:00'],
    ['saturday night at 1', '2026-12-27T01:00:00+01:00'],
  ]);

  // The Saturday before the clocks go forward.
  means(NEW_YORK, '2026-03-07T10:00:00-05:00', [
    ['tonight', '2026-03-07T20:00:00-05:00'],
    ['this afternoon', '2026-03-07T15:00:00-05:00'],
    ['today 18:30', '2026-03-07T18:30:00-05:00'],
    ['noon', '2026-03-07T12:00:00-05:00'],
    ['tomorrow', '2026-03-08T09:00:00-04:00'],
    ['in 1 day', '2026-03-08T10:00:00-04:00'],
    ['in 24 hours', '2026-03-08T11:00:00-04:00'],
    ['in 1 day and 2 hours', '2026-03-08T12:00:00-04:00'],
    ['sunday 1:59', '2026-03-08T01:59:00-05:00'],
    ['sunday 3am', '2026-03-08T03:00:00-04:00'],
    ['nov 1 12:30 am', '2026-11-01T00:30:00-04:00'],
    ['nov 1 2am', '2026-11-01T02:00:00-05:00'],
  ]);

  // Ten minutes before the last day of a year begins.
  means(KOLKATA, '2027-12-30T23:50:00+05:30', [
    ['20m', '2027-12-31T00:10:00+05:30'],
    ['midnight', '2027-12-31T00:00:00+05:30'],
    ['tomorrow 23:59', '2027-12-31T23:59:00+05:30'],
    ['in 2 days', '2028-01-01T23:50:00+05:30'],
    ['1 jan', '2028-01-01T09:00:00+05:30'],
    ['feb 29', '2028-02-29T09:00:00+05:30'],
    ['2028-02-29 6:15pm', '2028-02-29T18:15:00+05:30'],
    ['in 2 months', '2028-02-29T23:50:00+05:30'],
    ['friday', '2027-12-31T09:00:00+05:30'],
    ['2027-12-31T00:00Z', '2027-12-31T05:30:00+05:30'],
  ]);

  // Half past midnight on a Thursday, when the evening before is still "tonight".
  means(AUCKLAND, '2026-04-02T00:30:00+13:00', [
    ['tonight at 1', '2026-04-02T01:00:00+13:00'],
    ['tonight', '2026-04-02T20:00:00+13:00'],
    ['tomorrow', '2026-04-03T09:00:00+13:00'],
    ['sunday', '2026-04-05T09:00:00+12:00'],
    ['in 3 days', '2026-04-05T00:30:00+13:00'],
    ['in 4 days', '2026-04-06T00:30:00+12:00'],
    ['28 sep', '2026-09-28T09:00:00+13:00'],
    ['sept 26 at noon', '2026-09-26T12:00:00+12:00'],
  ]);

  test.each<NotedMeaning>([
    ['28 mar 2:30', BERLIN, '2027-03-27T12:00:00+01:00', '2027-03-28T03:30:00+02:00', 'skip 02:30 that day, so I took 03:30'],
    ['in 1 day', BERLIN, '2027-03-27T02:15:00+01:00', '2027-03-28T03:15:00+02:00', 'skip 02:15'],
    [
      'in 1 day and 2 hours',
      BERLIN,
      '2027-03-27T02:15:00+01:00',
      '2027-03-28T05:15:00+02:00',
      'The clocks change and skip 02:15 on 28 March, so I counted the rest from 03:15.',
    ],
    [
      'in 1 day and 23 hours',
      BERLIN,
      '2027-10-30T02:30:00+02:00',
      '2027-11-01T00:30:00+01:00',
      'The clocks change and 02:30 comes twice on 31 October. I counted the rest from the first one.',
    ],
    ['sunday midnight', 'Asia/Beirut', '2027-03-27T12:00:00+02:00', '2027-03-28T01:00:00+03:00', 'skip 00:00'],
    ['31.10. 2:30', BERLIN, '2027-10-30T12:00:00+02:00', '2027-10-31T02:30:00+02:00', 'I took the first one'],
    ['2:30', BERLIN, '2027-10-31T02:40:00+02:00', '2027-10-31T02:30:00+01:00', 'I took the second one'],
    ['tomorrow 2am', NEW_YORK, '2026-03-07T10:00:00-05:00', '2026-03-08T03:00:00-04:00', 'skip 02:00'],
    ['nov 1 at 1:30am', NEW_YORK, '2026-10-31T10:00:00-04:00', '2026-11-01T01:30:00-04:00', '01:30 comes twice'],
    ['sunday 2:30', AUCKLAND, '2026-09-26T10:00:00+12:00', '2026-09-27T03:30:00+13:00', 'skip 02:30'],
    ['sunday 2:30', AUCKLAND, '2026-04-04T10:00:00+13:00', '2026-04-05T02:30:00+13:00', '02:30 comes twice'],
    ['friday midnight', KOLKATA, '2026-12-24T10:00:00+05:30', '2026-12-25T00:00:00+05:30', 'the start of Friday'],
    ['friday midnight', KOLKATA, '2026-12-25T10:00:00+05:30', '2026-12-26T00:00:00+05:30', 'the end of Friday'],
    ['midnight today', KOLKATA, '2026-12-25T10:00:00+05:30', '2026-12-26T00:00:00+05:30', 'the end of Friday'],
  ])('"%s" in %s at %s is %s, and a note says why', (text, zone, now, expected, note): void => {
    const result = parseWhen(text, { now: ms(now), zone });
    expect(result).toMatchObject({ at: ms(expected) });
    expect('note' in result ? result.note : undefined).toContain(note);
  });

  test.each<readonly [text: string, problem: string]>([
    ...['3/4', '3/4 9:00', '3-4', '03/04/2027', '3.4', '18.10', '26-12-27', 'friday 10.10', '18.10 9:00'].map(
      (text: string): [string, string] => [text, 'year-month-day'],
    ),
    ...['tomorrow 3.4', '10.10 10.10', '18.10 18.10', '3/4.', '10.10 friday', '3/4 18.10'].map(
      (text: string): [string, string] => [text, 'year-month-day'],
    ),
    ...['30 feb', '31/31', '2027-02-29', '2027-13-01', '31 april', '0.1.', '30.2.', '30. 2. 2027.'].map(
      (text: string): [string, string] => [text, 'not in the calendar'],
    ),
    ...['yesterday', '5 minutes ago', 'last friday', '2026-12-25', 'today', 'tonight', '26 dec 2026', '26 dec 9:00', '0m'].map(
      (text: string): [string, string] => [text, 'already over'],
    ),
    ...['in 3 years', '2028-12-27', '2029-01-01', '999999999 weeks', '999999999 days at 9', '2 years and 1 minute'].map(
      (text: string): [string, string] => [text, 'more than 2 years ahead'],
    ),
    ...['tomorrow morning at 6pm', 'evening 9am'].map((text: string): [string, string] => [text, 'do not fit']),
    ...['', ' ', '5', 'in 5', 'soon', 'at', 'next', '25:00', '9:60', '13pm', '0am', 'half a month', '-5 minutes', '.', '5.'].map(
      (text: string): [string, string] => [text, 'could not read'],
    ),
    ...['tomorrow friday', '9:00 10:00', '18:30Z', 'tomorrow or friday', '1 dec 2 dec', 'x'.repeat(5000)].map(
      (text: string): [string, string] => [text, 'could not read'],
    ),
    ['monday 1 jan 2027', '2027-01-01 is a Friday'],
  ])('"%s" is refused: %s', (text: string, problem: string): void => {
    const result = parseWhen(text, { now: ms('2026-12-26T21:40:00+01:00'), zone: BERLIN });
    expect(result).not.toHaveProperty('at');
    expect('problem' in result ? result.problem : undefined).toContain(problem);
  });

  test.each<readonly [now: string, examples: string]>([
    ['2026-12-26T20:00:00+01:00', '`tonight at 23:00` or `in 1 hour`'],
    ['2026-12-26T21:40:00+01:00', '`tonight at 23:00` or `in 1 hour`'],
    ['2026-12-26T23:00:00+01:00', '`tonight at 1:00` or `in 1 hour`'],
    ['2026-12-26T23:59:00+01:00', '`tonight at 1:00` or `in 1 hour`'],
  ])('"tonight" at %s says that 20:00 is over and what works: %s', (now: string, examples: string): void => {
    const problem = `20:00 is already over tonight. Try ${examples}.`;
    expect(parseWhen('tonight', { now: ms(now), zone: BERLIN })).toEqual({ problem });
  });

  test('every example in a refusal is a time that works', () => {
    for (const [now, texts] of [
      ['2031-05-30T12:00:00+02:00', ['soon', '3/4', '30 feb', 'yesterday', 'evening 9am']],
      ['2031-05-30T20:00:00+02:00', ['tonight']],
      ['2031-05-30T22:59:59+02:00', ['tonight']],
      ['2031-05-30T23:00:00+02:00', ['tonight']],
      ['2031-05-30T23:59:59+02:00', ['tonight']],
    ] as const) {
      const options = { now: ms(now), zone: BERLIN };
      for (const text of texts) {
        const result = parseWhen(text, options);
        const examples = 'problem' in result ? [...result.problem.matchAll(/`([^`]+)`/g)] : [];
        expect(examples.length, text).toBeGreaterThan(0);
        for (const [, example = ''] of examples) expect(parseWhen(example, options), example).toHaveProperty('at');
      }
    }
  });

  test('whatever is typed, it never throws and never gives a time that is over or too far ahead', () => {
    // A fixed row of numbers that look random, so that a failure can be repeated.
    let seed = 20261226;
    const random = (below: number): number => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return Math.floor((seed / 2 ** 32) * below);
    };
    const words = (
      'in at on the next this and a an half quarter of today tomorrow tonight midnight noon morning evening night ' +
      'friday sun mon 31 dec 29 feb may 2026 2028 0 1 9 12 24 60 2:30 02:15 24:00 23:59 6pm 12am 9.30 18.10 11.11. 31.12. 3/4 31/12 ' +
      '2026-12-31 2027-03-28 2026-12-31T23:59Z +02:00 z m h d w days weeks months years hours 2h30 1.5 999999999 , . : - / ago'
    ).split(' ');
    const letters = 'abcdefhimnoprstuwyz0123456789 :./-+,TZ\n\u00e9\u{1f600}\u0000';
    const zones = [BERLIN, NEW_YORK, KOLKATA, AUCKLAND, '+05:30'];
    let understood = 0;
    for (let i = 0; i < 10_000; i++) {
      const parts = i % 4 ? words : [...letters];
      const picked = Array.from({ length: 1 + random(6) }, (): string => parts[random(parts.length)] ?? '');
      const text = picked.join(i % 4 && random(5) ? ' ' : '');
      const now = ms('2026-01-01T00:00:00Z') + random(1_000_000) * 60_000;
      const zone = zones[random(zones.length)] ?? BERLIN;
      const result = parseWhen(text, { now, zone });
      if ('problem' in result) continue;
      understood++;
      expect(Number.isInteger(result.at), text).toBe(true);
      expect(result.at, text).toBeGreaterThan(now);
      expect(result.at, text).toBeLessThanOrEqual(now + 732 * 86_400_000);
    }
    expect(understood).toBeGreaterThan(500);
  });
});

describe('nextOccurrence', () => {
  /** The first occurrences after the first one, each looked for from the one before. */
  function following(repeat: Repeat, zone: string, first: string, count: number): number[] {
    const firstDueAt = ms(first);
    const found: number[] = [];
    let after = firstDueAt;
    for (let i = 0; i < count; i++) {
      after = nextOccurrence({ firstDueAt, repeat, zone, after });
      found.push(after);
    }
    return found;
  }

  test.each<readonly [repeat: Repeat, zone: string, first: string, expected: readonly string[]]>([
    ['daily', BERLIN, '2027-03-27T09:00:00+01:00', ['2027-03-28T09:00:00+02:00', '2027-03-29T09:00:00+02:00']],
    ['daily', BERLIN, '2027-03-27T02:30:00+01:00', ['2027-03-28T03:30:00+02:00', '2027-03-29T02:30:00+02:00']],
    ['daily', BERLIN, '2027-10-30T02:30:00+02:00', ['2027-10-31T02:30:00+02:00', '2027-11-01T02:30:00+01:00']],
    ['weekdays', NEW_YORK, '2026-03-05T08:00:00-05:00', ['2026-03-06T08:00:00-05:00', '2026-03-09T08:00:00-04:00']],
    ['weekdays', NEW_YORK, '2026-10-30T08:00:00-04:00', ['2026-11-02T08:00:00-05:00', '2026-11-03T08:00:00-05:00']],
    ['weekdays', KOLKATA, '2026-12-26T08:00:00+05:30', ['2026-12-28T08:00:00+05:30', '2026-12-29T08:00:00+05:30']],
    ['weekly', AUCKLAND, '2026-03-30T18:00:00+13:00', ['2026-04-06T18:00:00+12:00', '2026-04-13T18:00:00+12:00']],
    ['weekly', AUCKLAND, '2026-09-21T18:00:00+12:00', ['2026-09-28T18:00:00+13:00', '2026-10-05T18:00:00+13:00']],
    [
      'monthly',
      BERLIN,
      '2028-01-31T10:00:00+01:00',
      ['2028-02-29T10:00:00+01:00', '2028-03-31T10:00:00+02:00', '2028-04-30T10:00:00+02:00', '2028-05-31T10:00:00+02:00'],
    ],
    ['monthly', BERLIN, '2026-09-30T10:00:00+02:00', ['2026-10-30T10:00:00+01:00', '2026-11-30T10:00:00+01:00']],
    ['monthly', NEW_YORK, '2026-12-31T10:00:00-05:00', ['2027-01-31T10:00:00-05:00', '2027-02-28T10:00:00-05:00']],
  ])('%s in %s keeps the time on the clock, first at %s', (repeat, zone, first, expected): void => {
    expect(following(repeat, zone, first, expected.length)).toEqual(expected.map(ms));
  });

  test('the first one is next while it is still ahead, and what was missed is left out', () => {
    const firstDueAt = ms('2026-01-31T09:00:00+01:00');
    const next = (repeat: Repeat, after: string): number =>
      nextOccurrence({ firstDueAt, repeat, zone: BERLIN, after: ms(after) });
    expect(next('daily', '2026-01-01T00:00:00Z')).toBe(firstDueAt);
    expect(next('daily', '2026-12-26T08:59:59+01:00')).toBe(ms('2026-12-26T09:00:00+01:00'));
    expect(next('daily', '2026-12-26T09:00:00+01:00')).toBe(ms('2026-12-27T09:00:00+01:00'));
    expect(next('weekdays', '2026-12-26T08:00:00+01:00')).toBe(ms('2026-12-28T09:00:00+01:00'));
    expect(next('weekly', '2026-12-26T09:00:00+01:00')).toBe(ms('2027-01-02T09:00:00+01:00'));
    expect(next('monthly', '2027-02-28T08:00:00+01:00')).toBe(ms('2027-02-28T09:00:00+01:00'));
    expect(next('monthly', '2027-02-28T09:00:00+01:00')).toBe(ms('2027-03-31T09:00:00+02:00'));
  });

  test('only the four ways to repeat are read', () => {
    expect(repeatSchema.options).toEqual(['daily', 'weekdays', 'weekly', 'monthly']);
    expect(repeatSchema.safeParse('hourly').success).toBe(false);
  });
});

describe('time zones', () => {
  test.each<readonly [text: string, zone: string]>([
    ['Europe/Berlin', BERLIN],
    ['europe/berlin', BERLIN],
    ['berlin', BERLIN],
    ['Munich', BERLIN],
    ['MÜNCHEN', BERLIN],
    ['germany', BERLIN],
    ['łódź', 'Europe/Warsaw'],
    ["cote d'ivoire", 'Africa/Abidjan'],
    [' Berlin ', BERLIN],
    ['new york', NEW_YORK],
    ['New_York', NEW_YORK],
    ['tokyo', 'Asia/Tokyo'],
    ['Japan', 'Asia/Tokyo'],
    ['US/Pacific', 'America/Los_Angeles'],
    ['kolkata', KOLKATA],
    ['Asia/Calcutta', KOLKATA],
    ['kyiv', 'Europe/Kyiv'],
    ['são paulo', 'America/Sao_Paulo'],
    ['buenos aires', 'America/Argentina/Buenos_Aires'],
    ['port-au-prince', 'America/Port-au-Prince'],
    ['knox', 'America/Indiana/Knox'],
    ['UTC', 'UTC'],
    ['GMT', 'GMT'],
    ['CET', 'CET'],
    ['cest', 'CET'],
    ['EST', NEW_YORK],
    ['PST', 'America/Los_Angeles'],
    ['pacific time', 'America/Los_Angeles'],
    ['BST', 'Europe/London'],
    ['IST', KOLKATA],
    ['UTC+2', '+02:00'],
    ['utc +2', '+02:00'],
    ['GMT-3:30', '-03:30'],
    ['+05:30', '+05:30'],
    ['+0530', '+05:30'],
    ['\u22125', '-05:00'],
    ['UTC+14', '+14:00'],
    ['Etc/GMT+5', 'Etc/GMT+5'],
  ])('"%s" is the zone %s', (text: string, zone: string): void => {
    expect(findTimeZone(text)).toBe(zone);
    expect(localTime(0, zone)).toContain(`(${zone})`);
  });

  test.each(['', 'atlantis', 'indiana', 'america', 'UTC+15', '-13', '5', '2026-12-31T23:59Z', 'constructor', '/'])(
    '"%s" is no zone, or more than one',
    (text: string): void => {
      expect(findTimeZone(text)).toBeUndefined();
    },
  );

  test('every place that is listed leads to its zone', () => {
    const wrong = [...PLACES].flatMap(([zone, places]: [string, readonly string[]]): string[] =>
      places.filter((place: string): boolean => findTimeZone(place) !== zone),
    );
    expect(wrong).toEqual([]);
  });

  test('a name that leaves the zone open is none, and all it could be are suggested', () => {
    for (const [name, zones] of OPEN_NAMES) {
      expect(findTimeZone(name), name).toBeUndefined();
      expect(suggestTimeZones(name, 25), name).toEqual(expect.arrayContaining([...zones]));
      for (const zone of zones) expect(findTimeZone(zone), name).toBe(zone);
    }
    expect(suggestTimeZones('usa', 3)).toEqual([NEW_YORK, 'America/Chicago', 'America/Los_Angeles']);
    expect(suggestTimeZones('georgia', 3)).toEqual([NEW_YORK, 'Asia/Tbilisi', 'Atlantic/South_Georgia']);
  });

  test('suggestions begin with what is meant, keep to the limit and are all zones that are found again', () => {
    expect(suggestTimeZones('ber', 5)[0]).toBe('Atlantic/Bermuda');
    expect(suggestTimeZones('ber', 5)).toContain(BERLIN);
    expect(suggestTimeZones('lon', 4)).toEqual([
      'Arctic/Longyearbyen',
      'Europe/London',
      'America/Blanc-Sablon',
      'America/Miquelon',
    ]);
    expect(suggestTimeZones('york', 25)).toEqual([NEW_YORK]);
    expect(suggestTimeZones('mun', 25)).toEqual([BERLIN]);
    expect(suggestTimeZones('calcutta', 25)).toEqual([KOLKATA]);
    expect(suggestTimeZones('utc+2', 25)).toEqual(['+02:00']);
    expect(suggestTimeZones('europe', 25)).toHaveLength(25);
    expect(suggestTimeZones('atlantis', 25)).toEqual([]);
    expect(suggestTimeZones('???', 25)).toEqual([]);
    expect(suggestTimeZones('', 3)).toHaveLength(3);
    for (const text of ['', 'a', 'america']) {
      for (const zone of suggestTimeZones(text, 1000)) expect(findTimeZone(zone)).toBe(zone);
    }
  });

  test('the local time is said in full, with the zone', () => {
    const at = ms('2026-12-26T20:40:00Z');
    expect(localTime(at, BERLIN)).toBe('Saturday, 26 December 2026, 21:40 (Europe/Berlin)');
    expect(localTime(at, AUCKLAND)).toBe('Sunday, 27 December 2026, 09:40 (Pacific/Auckland)');
    expect(localTime(at, '+05:30')).toBe('Sunday, 27 December 2026, 02:10 (+05:30)');
  });

  test('a day begins and ends at midnight in the zone, also when it has 23 or 25 hours or no midnight', () => {
    const at = ms('2026-12-26T20:40:00Z');
    expect(dayOf(at, BERLIN)).toBe('2026-12-26');
    expect(dayOf(at, KOLKATA)).toBe('2026-12-27');
    expect(nextMidnight(at, BERLIN)).toBe(ms('2026-12-27T00:00:00+01:00'));
    expect(nextMidnight(ms('2026-12-27T00:00:00+01:00'), BERLIN)).toBe(ms('2026-12-28T00:00:00+01:00'));
    expect(nextMidnight(ms('2027-03-28T00:00:00+01:00'), BERLIN)).toBe(ms('2027-03-29T00:00:00+02:00'));
    expect(nextMidnight(ms('2026-11-01T00:00:00-04:00'), NEW_YORK)).toBe(ms('2026-11-02T00:00:00-05:00'));
    // Beirut's clocks go from 23:59 on 27 March 2027 to 1:00.
    expect(nextMidnight(ms('2027-03-27T12:00:00+02:00'), 'Asia/Beirut')).toBe(ms('2027-03-28T01:00:00+03:00'));
  });
});
