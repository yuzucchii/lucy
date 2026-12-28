import type { Reminder } from '../models/reminder';

/** The first pause after a failure. Each further one is twice as long, up to the longest. */
const FIRST_PAUSE_MS = 30_000;
const LONGEST_PAUSE_MS = 60 * 60_000;

/** After this long nobody waits for a reminder any more. */
const GIVE_UP_MS = 24 * 60 * 60_000;

interface Attempts {
  /** The time it was due: a reminder that has moved on since starts over. */
  readonly dueAt: number;
  /** When it failed first. */
  readonly since: number;
  /** How often it has failed. */
  readonly failures: number;
  /** Not before this moment is it tried again. */
  readonly until: number;
}

/** What to do with a reminder that could not be sent. */
export interface FailedAttempt {
  /** Whether it is the first failure in a row. */
  readonly isFirst: boolean;
  /** Whether it was tried for long enough and is given up. */
  readonly isOver: boolean;
}

/**
 * Which reminders could not be sent, and when each is tried again. It is kept in memory alone, so after a restart all of
 * them are tried at once.
 */
export class Retries {
  private readonly failed = new Map<number, Attempts>();

  /**
   * @param now The clock, in milliseconds.
   */
  constructor(
    /** The clock, in milliseconds. */
    private readonly now: () => number,
  ) {}

  /** How many reminders have failed and are not sent yet. */
  get size(): number {
    return this.failed.size;
  }

  /**
   * Says whether a reminder has to wait.
   *
   * @param reminder The reminder.
   * @returns Whether it failed a short while ago.
   */
  isWaiting(reminder: Reminder): boolean {
    return (this.of(reminder)?.until ?? 0) > this.now();
  }

  /**
   * Notes that a reminder could not be sent.
   *
   * @param reminder The reminder.
   * @returns Whether that is new, and whether to give it up.
   */
  fail(reminder: Reminder): FailedAttempt {
    const now = this.now();
    const { since, failures } = this.of(reminder) ?? { since: now, failures: 0 };
    const pause = Math.min(LONGEST_PAUSE_MS, FIRST_PAUSE_MS * 2 ** failures);
    this.failed.set(reminder.id, { dueAt: reminder.dueAt, since, failures: failures + 1, until: now + pause });
    return { isFirst: failures === 0, isOver: now - since >= GIVE_UP_MS };
  }

  /**
   * Forgets a reminder, because it was sent or is gone.
   *
   * @param id Its number.
   */
  forget(id: number): void {
    this.failed.delete(id);
  }

  /**
   * Forgets all reminders but some.
   *
   * @param ids The numbers of those that are still there.
   */
  keep(ids: ReadonlySet<number>): void {
    for (const id of this.failed.keys()) if (!ids.has(id)) this.failed.delete(id);
  }

  private of({ id, dueAt }: Reminder): Attempts | undefined {
    const attempts = this.failed.get(id);
    return attempts?.dueAt === dueAt ? attempts : undefined;
  }
}
