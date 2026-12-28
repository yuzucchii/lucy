import { GatewayError } from './errors';

/** How long a request may take, in milliseconds. */
export interface TimeLimits {
  /** From sending it to the end of the answer. */
  whole: number;
  /** From sending it to the first sign of an answer. Absent: only the whole counts. */
  first?: number;
  /** From one sign of life to the next. */
  next?: number;
}

/** Runs along with one request and ends it when it takes too long. */
export class TimeLimit {
  private readonly controller = new AbortController();
  private readonly began = performance.now();
  private readonly whole: NodeJS.Timeout;
  private silence?: NodeJS.Timeout;

  /**
   * Starts the clock.
   *
   * @param limits How long the request may take.
   */
  constructor(
    /** How long the request may take. */
    private readonly limits: TimeLimits,
  ) {
    this.whole = this.after(limits.whole, 'took longer than');
    if (limits.first !== undefined) this.silence = this.after(limits.first, 'did not begin to answer within');
  }

  /** Fires when the time is up, with a {@link GatewayError} as its reason. */
  get signal(): AbortSignal {
    return this.controller.signal;
  }

  /** The milliseconds there are until the whole time is up. */
  get left(): number {
    return Math.max(this.began + this.limits.whole - performance.now(), 0);
  }

  /** Takes note of a sign of life: the wait for the next one begins. */
  heard(): void {
    clearTimeout(this.silence);
    const { next } = this.limits;
    if (next !== undefined) this.silence = this.after(next, 'broke off its answer and was silent for');
  }

  /** Stops the clock. */
  end(): void {
    clearTimeout(this.whole);
    clearTimeout(this.silence);
  }

  private after(milliseconds: number, what: string): NodeJS.Timeout {
    return setTimeout((): void => {
      this.controller.abort(
        new GatewayError(`AI Gateway ${what} ${milliseconds / 1_000} seconds.`, undefined, { kind: 'timeout' }),
      );
    }, milliseconds);
  }
}
