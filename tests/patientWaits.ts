import { vi } from 'vitest';
import type * as InTime from '../src/inTime';

/** Longer than any test runs: the longest a timer can be set to, about 25 days. */
const FOREVER_MS = 2 ** 31 - 1;

// The bot waits for Discord and Malachite only so long, and real time runs on while a busy computer gets nothing done.
// So in the tests such a wait runs out only where a test has the clock under control.
vi.mock('../src/inTime', async (importOriginal: <T>() => Promise<T>): Promise<typeof InTime> => {
  const { inTime } = await importOriginal<typeof InTime>();
  return {
    inTime: <T>(work: Promise<T>, ms: number, options?: InTime.WaitOptions): Promise<T | undefined> =>
      inTime(work, vi.isFakeTimers() ? ms : FOREVER_MS, options),
  };
});
