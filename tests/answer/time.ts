import { vi } from 'vitest';

/** The timers an answer waits with, and the clock it reads. The database and the fake Discord need none of them. */
export const TIMERS: Parameters<typeof vi.useFakeTimers>[0] = {
  toFake: ['setTimeout', 'clearTimeout', 'performance'],
};

/** Lets what can go on without a timer do so once. */
const turn = (): Promise<unknown> => new Promise((done: (value: unknown) => void) => setImmediate(done));

/** Lets everything run that waits for no timer. */
export async function settle(): Promise<void> {
  for (let round = 0; round < 20; round++) await turn();
}

/**
 * Waits until something is so, without moving the clock.
 *
 * @param isSo Says whether it is.
 * @returns Once it is.
 */
export async function until(isSo: () => boolean | Promise<boolean>): Promise<void> {
  while (!(await isSo())) await turn();
}

/**
 * Waits for a while by the clock under control: to be used as a stand-in that is slow.
 *
 * @param ms How long, in milliseconds.
 * @returns Once the clock has been moved that far.
 */
export function pause(ms: number): Promise<void> {
  return new Promise<void>((done: () => void) => void setTimeout(done, ms));
}

/**
 * Moves the clock on in small steps, and only when nothing else is left to do, until some work has ended.
 *
 * @param work The work.
 * @param stepMs How far each step goes, in milliseconds. Longer ones take less time to wait for long.
 * @returns How long it took by that clock, in milliseconds, to the next step. While the machine is busy it can be a few
 *   steps more, because not everything that can go on without the clock is done by then.
 */
export async function timeOf(work: Promise<unknown>, stepMs: number = 10): Promise<number> {
  const began = performance.now();
  let ended = false;
  const end = (): void => void (ended = true);
  void work.then(end, end);
  for (await settle(); !ended; await settle()) await vi.advanceTimersByTimeAsync(stepMs);
  return performance.now() - began;
}
