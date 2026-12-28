import type { AccessEntry } from '../models/accessEntry';

/**
 * The longest the timer sleeps. A timer stands still while the computer sleeps and knows nothing of a clock that is
 * set, so what ran out meanwhile is found this much later at most.
 */
const LONGEST_SLEEP_MS = 60 * 60_000;

/** Told which entries have run out since it was last told. */
export type ExpiryListener = (ended: readonly AccessEntry[]) => void;

/**
 * Notices when an entry runs out. What someone may do never waits for it: that is worked out from the clock each time.
 * It is for what has to be put right afterwards, such as who sees a channel.
 */
export class ExpiryTimer {
  private readonly listeners: ExpiryListener[] = [];
  private timer: NodeJS.Timeout | undefined;
  private running = false;
  /** What ended up to this moment has been told, or was over before there was anyone to tell. */
  private seenUntil: number;

  /**
   * @param entries Gives the entries as they are at that moment.
   * @param now The clock, in milliseconds.
   */
  constructor(
    /** Gives the entries as they are at that moment. */
    private readonly entries: () => Iterable<AccessEntry>,
    /** The clock, in milliseconds. */
    private readonly now: () => number,
  ) {
    this.seenUntil = now();
  }

  /**
   * Has someone told of entries that run out from now on.
   *
   * @param listener Whom to tell.
   * @returns Nothing.
   */
  onExpired(listener: ExpiryListener): void {
    this.listeners.push(listener);
  }

  /** Begins to watch, first telling what ran out since it was made. */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.look();
  }

  /** Ends the watching. */
  stop(): void {
    this.running = false;
    clearTimeout(this.timer);
  }

  /**
   * Sets the timer for the entry that ends next, or for this moment when one has ended that is not told yet. To be
   * called whenever the entries have changed.
   */
  wind(): void {
    clearTimeout(this.timer);
    if (!this.running) return;
    const now = this.now();
    // The clock may have been set back since the last look.
    const told = Math.min(this.seenUntil, now);
    const ahead = [...this.entries()].flatMap(({ expiresAt }: AccessEntry): number[] =>
      expiresAt !== null && expiresAt > told ? [Math.max(0, expiresAt - now)] : [],
    );
    if (!ahead.length) return;
    this.timer = setTimeout((): void => this.look(), Math.min(LONGEST_SLEEP_MS, ...ahead));
    // It is no reason for the program to go on running.
    this.timer.unref();
  }

  /** Tells what has run out since the last look. */
  private look(): void {
    const since = this.seenUntil;
    const now = this.now();
    this.seenUntil = now;
    const ended = [...this.entries()].filter(
      ({ expiresAt }: AccessEntry): boolean => expiresAt !== null && expiresAt > since && expiresAt <= now,
    );
    this.wind();
    if (ended.length) for (const listener of this.listeners) listener(ended);
  }
}
