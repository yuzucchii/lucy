/** Runs work one piece at a time, in the order it is asked for. */
export type SerialQueue = <T>(work: () => Promise<T>) => Promise<T>;

/**
 * A new queue. Work that fails tells its caller and holds nothing up.
 *
 * @returns The queue.
 */
export function serialQueue(): SerialQueue {
  let last: Promise<unknown> = Promise.resolve();
  return <T>(work: () => Promise<T>): Promise<T> => {
    const result = last.then(work);
    // The caller gets a failure through `result`; the next in line starts either way.
    last = result.catch(() => undefined);
    return result;
  };
}
