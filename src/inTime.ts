import { untilStopped } from './tools/untilStopped';

/** What else ends a wait, and who hears of what goes wrong after it. */
export interface WaitOptions {
  /** Fires when nobody wants any more what is waited for. */
  signal?: AbortSignal;
  /** Told why the work failed when that was after the wait. */
  onLateFailure?: (error: unknown) => void;
}

/**
 * Waits for what something else is asked for, such as Discord, but no longer than an answer may be held up by it.
 *
 * @param work What it is asked for. It goes on when nobody waits any more.
 * @param ms The longest wait, in milliseconds.
 * @param options What else ends the wait, and who hears of a failure after it. Without that, `work` has to report it.
 * @returns What it gives, or undefined when that takes longer. Rejects when it fails before that, and with the signal's
 *   reason once that has fired.
 */
export async function inTime<T>(
  work: Promise<T>,
  ms: number,
  { signal, onLateFailure }: WaitOptions = {},
): Promise<T | undefined> {
  const late = Promise.withResolvers<undefined>();
  let isLate = false;
  const timer = setTimeout((): void => {
    isLate = true;
    late.resolve(undefined);
  }, ms);
  work.catch((error: unknown): void => {
    if (isLate || signal?.aborted) onLateFailure?.(error);
  });
  try {
    return await untilStopped(Promise.race([work, late.promise]), signal);
  } finally {
    clearTimeout(timer);
  }
}
