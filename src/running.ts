import { randomUUID } from 'node:crypto';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { z } from 'zod';
import type { AccessList } from './access';

/** What comes of asking to stop an answer. `gone`: it is finished, or there never was one. */
export const STOP_OUTCOMES = ['stopped', 'not-yours', 'gone'] as const;

/** One of {@link STOP_OUTCOMES}. */
export type StopOutcome = (typeof STOP_OUTCOMES)[number];

/** Accepts one of {@link STOP_OUTCOMES}. */
export const stopOutcomeSchema = z.enum(STOP_OUTCOMES);

/** An answer that is being written. */
export interface RunningAnswer {
  /** Names it, such as in the custom id of its stop button. */
  readonly id: string;
  /** Fires when it is to end early. */
  readonly signal: AbortSignal;
  /** Says that it is finished, however it ended. To be called always: until then it counts as running. */
  readonly end: () => void;
}

/** The answers that are being written, so that they can be stopped. */
export class RunningAnswers {
  private readonly answers = new Map<string, { userId: string; stop: AbortController; ended: Promise<void> }>();
  /** Whether the bot is about to end. */
  private ending = false;

  /**
   * @param access Says who the owner is: they may stop any answer.
   */
  constructor(
    /** Says who the owner is. */
    private readonly access: Pick<AccessList, 'isOwner'>,
  ) {}

  /**
   * Notes that an answer is begun. When the bot is about to end, its signal has fired from the start.
   *
   * @param userId Whom it is for.
   * @returns What names it, what ends it early, and what says that it is finished.
   */
  begin(userId: string): RunningAnswer {
    const id = randomUUID();
    const stop = new AbortController();
    if (this.ending) stop.abort();
    const { promise: ended, resolve } = Promise.withResolvers<void>();
    this.answers.set(id, { userId, stop, ended });
    const end = (): void => {
      this.answers.delete(id);
      resolve();
    };
    return { id, signal: stop.signal, end };
  }

  /**
   * Stops an answer, for the person it is for or for the owner.
   *
   * @param id What names it. It may come from a custom id: anything that names no answer is `gone`.
   * @param userId Who wants it stopped, by their Discord user id.
   * @returns What came of it. An answer that is stopped twice before it has ended is `stopped` both times.
   */
  stop(id: string, userId: string): StopOutcome {
    const answer = this.answers.get(id);
    if (!answer) return 'gone';
    if (answer.userId !== userId && !this.access.isOwner(userId)) return 'not-yours';
    answer.stop.abort();
    return 'stopped';
  }

  /**
   * Stops every answer, because the bot is about to end, also those that are begun from now on.
   *
   * @returns Once each has ended: until then what was written of it is still being sent.
   */
  async stopAll(): Promise<void> {
    this.ending = true;
    for (const { stop } of this.answers.values()) stop.abort();
    while (this.answers.size) {
      await Promise.all([...this.answers.values()].map(({ ended }: { ended: Promise<void> }): Promise<void> => ended));
      // What waited for one of them has begun by the next turn of the event loop, and is waited for as well.
      await nextTurn();
    }
  }
}
