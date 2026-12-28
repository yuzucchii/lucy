import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ExpiryTimer } from '../../src/access';
import type { AccessEntry } from '../../src/models/accessEntry';
import { makeAccessEntry } from '../factories/accessEntry';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const START = Date.UTC(2026, 5, 1);

describe('the timer for entries that run out', () => {
  let entries: AccessEntry[];
  let told: string[][];
  let timer: ExpiryTimer;

  const ending = (subjectId: string, expiresAt: number | null): AccessEntry => makeAccessEntry({ subjectId, expiresAt });
  const make = (now: () => number = Date.now): ExpiryTimer => {
    const made = new ExpiryTimer(() => entries, now);
    made.onExpired((ended) => told.push(ended.map(({ subjectId }) => subjectId)));
    return made;
  };

  beforeEach(() => {
    vi.useFakeTimers({ now: START });
    entries = [];
    told = [];
    timer = make();
  });
  afterEach(() => {
    timer.stop();
    vi.useRealTimers();
  });

  test('tells once, when each entry ends', () => {
    entries = [ending('1', START + 5 * MINUTE), ending('2', START + 5 * MINUTE), ending('3', START + 7 * MINUTE), ending('4', null)];
    timer.start();

    vi.advanceTimersByTime(5 * MINUTE - 1);
    expect(told).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(told).toEqual([['1', '2']]);
    vi.advanceTimersByTime(48 * HOUR);
    expect(told).toEqual([['1', '2'], ['3']]);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('looks at least every hour, so that it catches up after the computer slept', () => {
    let slept = 0;
    timer = make(() => Date.now() + slept);
    entries = [ending('1', START + 100 * HOUR)];
    timer.start();
    vi.advanceTimersByTime(30 * MINUTE);

    // The timer stood still while the clock went on.
    slept = 200 * HOUR;
    vi.advanceTimersByTime(30 * MINUTE);

    expect(told).toEqual([['1']]);
  });

  test('tells what ended while the computer slept, also when an entry changes before it looks again', () => {
    let slept = 0;
    timer = make(() => Date.now() + slept);
    entries = [ending('1', START + 100 * HOUR)];
    timer.start();
    slept = 200 * HOUR;

    timer.wind();
    vi.advanceTimersByTime(1);

    expect(told).toEqual([['1']]);
  });

  test('is set anew for an entry that ends sooner, and for one that no longer ends', () => {
    entries = [ending('1', START + 40 * MINUTE)];
    timer.start();
    entries = [ending('1', null), ending('2', START + MINUTE)];
    timer.wind();

    vi.advanceTimersByTime(MINUTE);
    expect(told).toEqual([['2']]);
    vi.advanceTimersByTime(HOUR);
    expect(told).toEqual([['2']]);
  });

  test('tells on its start what ended since it was made, and nothing older', () => {
    entries = [ending('1', START - 1), ending('2', START + MINUTE)];
    vi.advanceTimersByTime(2 * MINUTE);

    timer.start();
    timer.start();

    expect(told).toEqual([['2']]);
  });

  test('does nothing before it is started or once it is stopped, and keeps no program running', () => {
    entries = [ending('1', START + MINUTE)];
    timer.wind();
    expect(vi.getTimerCount()).toBe(0);

    timer.start();
    timer.stop();
    timer.wind();
    vi.advanceTimersByTime(HOUR);
    expect(told).toEqual([]);

    vi.useRealTimers();
    const keepingAwake = (): number => process.getActiveResourcesInfo().filter((kind) => kind === 'Timeout').length;
    entries = [ending('1', Date.now() + HOUR)];
    const before = keepingAwake();
    timer.start();
    expect(keepingAwake()).toBe(before);
  });
});
