import { describe, expect, test } from 'vitest';
import { type PastMoment, type PastProblem, parsePast } from '../src/time/past';

/** Milliseconds of a moment written with its offset, so that every expectation can be checked by eye. */
const ms = (iso: string): number => Date.parse(iso);

const BERLIN = 'Europe/Berlin';
const NEW_YORK = 'America/New_York';

/** What is typed, and the moment it means. */
type Meaning = readonly [text: string, expected: string];

function means(zone: string, now: string, meanings: readonly Meaning[]): void {
  test.each(meanings)(`"%s" is %s for someone in ${zone} at ${now}`, (text: string, expected: string): void => {
    expect(parsePast(text, { now: ms(now), zone })).toEqual({ at: ms(expected) });
  });
}

function reads(text: string, now: string, zone: string = BERLIN): PastMoment | PastProblem {
  return parsePast(text, { now: ms(now), zone });
}

/** What is said about a text that names no moment in the past. */
function problemOf(text: string, now: string): string {
  const read = reads(text, now);
  return 'problem' in read ? read.problem : expect.fail(`"${text}" was read as ${new Date(read.at).toISOString()}`);
}

describe('parsePast', () => {
  // A Sunday evening.
  means(BERLIN, '2026-12-27T21:40:00+01:00', [
    ['now', '2026-12-27T21:40:00+01:00'],
    ['3h', '2026-12-27T18:40:00+01:00'],
    ['3 hours ago', '2026-12-27T18:40:00+01:00'],
    ['since 3h', '2026-12-27T18:40:00+01:00'],
    ['last 3 hours', '2026-12-27T18:40:00+01:00'],
    ['the last hour', '2026-12-27T20:40:00+01:00'],
    ['past hour', '2026-12-27T20:40:00+01:00'],
    ['half an hour ago', '2026-12-27T21:10:00+01:00'],
    ['1.5 days ago', '2026-12-26T09:40:00+01:00'],
    ['2 weeks ago', '2026-12-13T21:40:00+01:00'],
    ['A couple of days ago.', '2026-12-25T21:40:00+01:00'],
    ['last 3 days', '2026-12-24T21:40:00+01:00'],
    ['a month ago', '2026-11-27T21:40:00+01:00'],
    ['2 years ago', '2024-12-27T21:40:00+01:00'],
    ['today', '2026-12-27T00:00:00+01:00'],
    ['yesterday', '2026-12-26T00:00:00+01:00'],
    ['Since yesterday!', '2026-12-26T00:00:00+01:00'],
    ['yesterday 18:00', '2026-12-26T18:00:00+01:00'],
    ['at 6 p.m. yesterday', '2026-12-26T18:00:00+01:00'],
    ['yesterday at 9', '2026-12-26T09:00:00+01:00'],
    ['yesterday noon', '2026-12-26T12:00:00+01:00'],
    ['yesterday evening at 8', '2026-12-26T20:00:00+01:00'],
    ['the day before yesterday', '2026-12-25T00:00:00+01:00'],
    ['3 days ago at 18:00', '2026-12-24T18:00:00+01:00'],
    ['at 18:00 3 days ago', '2026-12-24T18:00:00+01:00'],
    ['last week', '2026-12-20T00:00:00+01:00'],
    ['last month', '2026-11-27T00:00:00+01:00'],
    ['last year', '2025-12-27T00:00:00+01:00'],
    ['last night', '2026-12-26T17:00:00+01:00'],
    ['last night at 11', '2026-12-26T23:00:00+01:00'],
    ['last night at 1', '2026-12-27T01:00:00+01:00'],
    ['tonight', '2026-12-27T17:00:00+01:00'],
    ['this morning', '2026-12-27T00:00:00+01:00'],
    ['this afternoon', '2026-12-27T12:00:00+01:00'],
    ['monday', '2026-12-21T00:00:00+01:00'],
    ['last monday', '2026-12-21T00:00:00+01:00'],
    ['last mon 18:30', '2026-12-21T18:30:00+01:00'],
    ['sunday', '2026-12-27T00:00:00+01:00'],
    ['last sunday', '2026-12-20T00:00:00+01:00'],
    // Ten in the evening of this Sunday is still ahead.
    ['sunday 22:00', '2026-12-20T22:00:00+01:00'],
    ['18:00', '2026-12-27T18:00:00+01:00'],
    ['22:00', '2026-12-26T22:00:00+01:00'],
    ['midnight', '2026-12-27T00:00:00+01:00'],
    ['2026-12-24', '2026-12-24T00:00:00+01:00'],
    ['2026-12-24 18:30', '2026-12-24T18:30:00+01:00'],
    ['2026-12-24T18:30:00Z', '2026-12-24T18:30:00Z'],
    ['24.12.', '2026-12-24T00:00:00+01:00'],
    ['24 december', '2026-12-24T00:00:00+01:00'],
    ['thursday 24 dec', '2026-12-24T00:00:00+01:00'],
    ['30 december', '2025-12-30T00:00:00+01:00'],
    ['29 feb', '2024-02-29T00:00:00+01:00'],
    ['1 july 2026', '2026-07-01T00:00:00+02:00'],
  ]);

  // The same words at the same moment name another day further west.
  means(NEW_YORK, '2026-12-27T02:30:00Z', [
    ['today', '2026-12-26T00:00:00-05:00'],
    ['yesterday', '2026-12-25T00:00:00-05:00'],
    ['last saturday', '2026-12-19T00:00:00-05:00'],
  ]);

  // An hour after midnight the night that began yesterday still goes on.
  means(BERLIN, '2026-12-27T01:00:00+01:00', [
    ['tonight', '2026-12-26T17:00:00+01:00'],
    ['last night', '2026-12-26T17:00:00+01:00'],
    ['today', '2026-12-27T00:00:00+01:00'],
  ]);

  // The clocks went forward in the night to 29 March and back in the night to 25 October.
  means(BERLIN, '2026-03-29T12:00:00+02:00', [
    ['yesterday', '2026-03-28T00:00:00+01:00'],
    ['1 day ago', '2026-03-28T12:00:00+01:00'],
    ['24h', '2026-03-28T11:00:00+01:00'],
    ['today', '2026-03-29T00:00:00+01:00'],
  ]);
  means(BERLIN, '2026-10-25T12:00:00+01:00', [
    ['yesterday 12:00', '2026-10-24T12:00:00+02:00'],
    ['24h', '2026-10-24T13:00:00+02:00'],
    ['today', '2026-10-25T00:00:00+02:00'],
  ]);

  test('says what it took when the clocks changed at the very time that was typed', () => {
    expect(reads('yesterday 2:30', '2026-03-30T12:00:00+02:00')).toEqual({
      at: ms('2026-03-29T03:30:00+02:00'),
      note: 'The clocks changed and skipped 02:30 that day, so I took 03:30.',
    });
    expect(reads('yesterday 2:30', '2026-10-26T12:00:00+01:00')).toEqual({
      at: ms('2026-10-25T02:30:00+02:00'),
      note: 'The clocks changed and 02:30 came twice that day. I took the first one.',
    });
  });

  test('begins a day after the clock change that skipped its midnight, without a note', () => {
    expect(reads('yesterday', '2026-09-07T12:00:00-03:00', 'America/Santiago')).toEqual({
      at: ms('2026-09-06T01:00:00-03:00'),
    });
  });

  test('says which midnight of a day it took', () => {
    expect(reads('yesterday at midnight', '2026-12-27T21:40:00+01:00')).toEqual({
      at: ms('2026-12-26T00:00:00+01:00'),
      note: 'I took midnight as the start of Saturday.',
    });
  });

  test.each([
    'tomorrow',
    'in 3 hours',
    '3h from now',
    'next friday',
    'next week',
    'today 23:00',
    '2027-01-01',
    'tonight at 23:00',
  ])('"%s" is still ahead', (text: string) => {
    expect(problemOf(text, '2026-12-27T21:40:00+01:00')).toContain('still ahead');
  });

  test('"tonight" is still ahead by day', () => {
    expect(problemOf('tonight', '2026-12-27T10:00:00+01:00')).toContain('still ahead');
  });

  test.each([
    '',
    'soon',
    'the other day',
    'ago',
    'last',
    'last pizza',
    'yesterday today',
    'yesterday monday',
    '3 hours ago at 18:00',
    '5',
    '3 apples ago',
    `yesterday ${'x'.repeat(200)}`,
  ])('"%s" is not guessed at', (text: string) => {
    expect(problemOf(text, '2026-12-27T21:40:00+01:00')).toMatch(
      /could not read that.*`2026-12-20 18:30`/,
    );
  });

  test('says what is wrong with a date', () => {
    const now = '2026-12-27T21:40:00+01:00';
    expect(problemOf('03/04/2026', now)).toContain('the day from the month');
    expect(problemOf('2026-02-30', now)).toContain('no such date');
    expect(problemOf('friday 24 dec 2026', now)).toContain('2026-12-24 was a Thursday');
    expect(problemOf('yesterday morning at 18:00', now)).toContain('do not fit together');
  });

  test('goes back a hundred years and no further, however large the number', () => {
    const now = '2026-12-27T21:40:00+01:00';
    expect(reads('100 years ago', now)).toEqual({ at: ms('1926-12-27T21:40:00+01:00') });
    for (const text of ['101 years ago', '999999999 years ago', '999999999 days ago at 9', '999999999h', '1492-10-12']) {
      expect(problemOf(text, now)).toContain('100 years');
    }
  });
});
