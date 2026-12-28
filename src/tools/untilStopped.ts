/**
 * Waits for work, but no longer than it is wanted. Not everything that runs can be ended, and nobody should have to
 * wait for what they have stopped.
 *
 * @param work What is being done. When it goes on after the signal, what comes of it is dropped.
 * @param signal Fires when the work is no longer wanted.
 * @returns What the work gives. Rejects with the signal's reason once that has fired.
 */
export async function untilStopped<T>(work: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (!signal) return work;
  const stopped = Promise.withResolvers<never>();
  const stop = (): void => stopped.reject(signal.reason);
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) stop();
  try {
    return await Promise.race([stopped.promise, work]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}
