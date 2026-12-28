import { Refusal } from './refusal';

/** How long a value is remembered. */
export interface RememberedOptions<T> {
  /** A value younger than this is given as it is. */
  freshMs: number;
  /** A value younger than this is still given at once, while it is loaded anew. An older one is not used any more. */
  staleMs: number;
  /** The clock, in milliseconds; the system's when absent. */
  now?: () => number;
  /**
   * Says whether a value may be given again. One that may not goes to those who wait for it, and what was known before
   * is forgotten with it, because it is out of date. Every value may when absent.
   */
  worthKeeping?: (value: T) => boolean;
}

/** A value that is slow to load and changes seldom. */
export interface Remembered<T> {
  /**
   * Gives the value: at once while it is young enough, otherwise once it is loaded. Callers at the same time share one
   * load.
   *
   * @returns The value. Rejects with what the load failed with, when it had to be waited for.
   */
  get: () => Promise<T>;
  /**
   * Says that the value is about to be asked for in another way than by a load. An answer takes the place of those to
   * earlier questions only, whichever arrives first.
   *
   * @returns Takes the answer, once it is there. When there is none it need not be called.
   */
  ask: () => (value: T) => void;
  /**
   * Loads the value in the background, unless a fresh one is there, so that the first caller need not wait.
   *
   * @param onFailure Told why, in one line that is safe to log, when this load fails, and from now on whenever a load
   *   in the background does. It takes the place of the one given before, and must not throw.
   * @returns Nothing.
   */
  warm: (onFailure: (line: string) => void) => void;
}

/**
 * Why a load failed, in one line for the log. Only the words of a {@link Refusal} are known to be safe there: any
 * other error, and what caused it, can hold a key or a local path.
 */
function reasonOf(error: unknown): string {
  return error instanceof Refusal ? error.message.replace(/\s+/g, ' ').trim() : 'An unexpected error.';
}

/**
 * Remembers what `load` gives. Nothing is loaded before somebody asks, and no timer runs. A load that fails is not
 * remembered: the next caller tries again, and a value from before stays until it is too old.
 *
 * @param load Loads the value.
 * @param options How long it is remembered.
 * @returns The value, as it is asked for.
 */
export function remembered<T>(
  load: () => Promise<T>,
  { freshMs, staleMs, now = Date.now, worthKeeping = (): boolean => true }: RememberedOptions<T>,
): Remembered<T> {
  let known: { value: T; at: number } | undefined;
  /** How many times the value was asked for. Questions are told apart by this and not by the clock, which can jump. */
  let asked = 0;
  /** The number of the latest question that has an answer. */
  let answered = 0;
  let loading: Promise<T> | undefined;
  /** The load whose failure is already going to be reported, so that it is reported once. */
  let reported: Promise<T> | undefined;
  let report = (line: string): void => console.warn(`Could not load a remembered value anew: ${line}`);

  const ask = (): ((value: T) => void) => {
    const question = ++asked;
    return (value: T): void => {
      if (question < answered) return;
      answered = question;
      known = worthKeeping(value) ? { value, at: now() } : undefined;
    };
  };

  /** The age of a value. One from the future means that the clock was set back: its age is not known. */
  const ageOf = ({ at }: { at: number }): number => (at > now() ? Infinity : now() - at);

  /** The load that is running, or a new one. */
  const reload = (): Promise<T> => {
    if (loading) return loading;
    const remember = ask();
    // Started inside a promise, so that a `load` that throws at once also ends as a rejection.
    loading = new Promise<T>((resolve: (value: Promise<T>) => void): void => resolve(load()))
      .then((value: T): T => {
        remember(value);
        return value;
      })
      .finally((): void => {
        loading = undefined;
      });
    return loading;
  };

  const reloadInBackground = (): void => {
    const running = reload();
    if (running === reported) return;
    reported = running;
    running.catch((error: unknown): void => report(reasonOf(error)));
  };

  return {
    get: async (): Promise<T> => {
      if (!known) return reload();
      const { value } = known;
      const age = ageOf(known);
      if (age >= staleMs) return reload();
      if (age >= freshMs) reloadInBackground();
      return value;
    },
    ask,
    warm: (onFailure: (line: string) => void): void => {
      report = onFailure;
      if (!known || ageOf(known) >= freshMs) reloadInBackground();
    },
  };
}
