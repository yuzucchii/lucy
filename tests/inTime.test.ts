import { afterEach, describe, expect, test, vi } from 'vitest';
import { inTime } from '../src/inTime';
import { pause, TIMERS } from './answer/time';

const LIMIT_MS = 1_000;

afterEach(() => {
  vi.useRealTimers();
});

/** Fails after a while, by the clock of that moment. */
const failAfter = async (ms: number): Promise<never> => {
  await pause(ms);
  throw new Error('too bad');
};

describe('a wait', () => {
  test('gives what was waited for, and leaves no timer behind', async () => {
    vi.useFakeTimers(TIMERS);

    await expect(inTime(Promise.resolve('here'), LIMIT_MS)).resolves.toBe('here');

    expect(vi.getTimerCount()).toBe(0);
  });

  test('ends without it after its limit, and a failure that comes later is still told', async () => {
    vi.useFakeTimers(TIMERS);
    const onLateFailure = vi.fn<(error: unknown) => void>();
    const waited = inTime(failAfter(LIMIT_MS + 1), LIMIT_MS, { onLateFailure });

    await vi.advanceTimersByTimeAsync(LIMIT_MS);
    await expect(waited).resolves.toBeUndefined();
    expect(onLateFailure).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(onLateFailure).toHaveBeenCalledExactlyOnceWith(new Error('too bad'));
  });

  test('fails with the work, and that is told only once', async () => {
    const onLateFailure = vi.fn<(error: unknown) => void>();

    await expect(inTime(failAfter(0), LIMIT_MS, { onLateFailure })).rejects.toThrow('too bad');

    expect(onLateFailure).not.toHaveBeenCalled();
  });

  test('ends when nobody wants it any more', async () => {
    const stop = new AbortController();
    const waited = inTime(new Promise<void>((): void => undefined), LIMIT_MS, { signal: stop.signal });

    stop.abort(new Error('stopped'));

    await expect(waited).rejects.toThrow('stopped');
  });

  // tests/patientWaits.ts: otherwise a test could fail only because the computer is busy with something else.
  test('runs out in the tests only where one has the clock under control', async () => {
    const slow = pause(30).then((): string => 'late, but here');

    await expect(inTime(slow, 1)).resolves.toBe('late, but here');
  });
});
