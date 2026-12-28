import type { UsingClient } from 'seyfert';
import { untilStopped } from '../../tools/untilStopped';

/** One part of what the model is given to answer with. */
export interface Part<T> {
  /** What it is. */
  readonly value: T;
  /** What the model must know about it, such as that some of it is missing. */
  readonly notes: readonly string[];
}

/**
 * Reads a part that only helps an answer.
 *
 * @param what What is read, as the log is to name it.
 * @param read Reads it.
 * @param otherwise What stands in for it when that fails, or when the answer is stopped before it is there.
 * @returns The part, or what stands in for it: this never rejects.
 */
export type ReadPart = <T>(what: string, read: () => Promise<Part<T>>, otherwise: Part<T>) => Promise<Part<T>>;

/**
 * Makes a part.
 *
 * @param value What it is.
 * @param notes What the model must know about it, if anything.
 * @returns The part.
 */
export function part<T>(value: T, ...notes: readonly string[]): Part<T> {
  return { value, notes };
}

/**
 * Makes what reads the parts of one answer. A part that cannot be read costs what it would have helped and never the
 * answer: the log says why, and the answer goes on with what stands in for it.
 *
 * @param client Its log.
 * @param signal Fires when the answer is no longer wanted: then no part is waited for, and none is begun.
 * @returns What reads them.
 */
export function partReader({ logger }: Pick<UsingClient, 'logger'>, signal: AbortSignal | undefined): ReadPart {
  return async <T>(what: string, read: () => Promise<Part<T>>, otherwise: Part<T>): Promise<Part<T>> => {
    if (signal?.aborted) return otherwise;
    try {
      return await untilStopped(read(), signal);
    } catch (error) {
      // What ends because of the stop has not failed.
      if (!signal?.aborted) logger.error(`Could not read ${what}, so an answer goes without it:`, error);
      return otherwise;
    }
  };
}
