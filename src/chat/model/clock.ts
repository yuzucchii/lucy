import type { UsingClient } from 'seyfert';
import type { AnswerHooks } from '../../answer';
import type { LoopTurn } from '../../malachite/toolLoop';
import type { ChatDependencies } from '../dependencies';

const seconds = (ms: number): string => `${(ms / 1_000).toFixed(1)} s`;

/** Takes the time of one answer, from the question to its last word. */
export class AnswerClock {
  private readonly began: number;
  private contextMs?: number;
  private firstTextMs?: number;

  /**
   * Starts the clock.
   *
   * @param client Its log.
   * @param dependencies The time, and where the times of the latest answers are remembered.
   * @param userId Whom the answer is for.
   */
  constructor(
    /** Its log. */
    private readonly client: Pick<UsingClient, 'logger'>,
    /** The time, and where the times of the latest answers are remembered. */
    private readonly dependencies: Pick<ChatDependencies, 'now' | 'timings'>,
    /** Whom the answer is for. */
    private readonly userId: string,
  ) {
    this.began = dependencies.now();
  }

  /** Notes that everything the model is given is there. */
  gathered(): void {
    this.contextMs = this.passed();
  }

  /**
   * Has the first words of the answer noted, when somebody is told of them.
   *
   * @param hooks Who is told of the answer, as it is shown, while it is written.
   * @returns Hooks that tell them the same.
   */
  listen({ onText, onStatus, signal }: AnswerHooks): AnswerHooks {
    const heard = (text: string): void => {
      if (text) this.firstTextMs ??= this.passed();
      onText?.(text);
    };
    return { onText: onText && heard, onStatus, signal };
  }

  /**
   * Writes down how long the answer took. One that the model could not finish is no answer, and is left out.
   *
   * @param turn What the model said.
   * @param before What it had said before a confirmation, when it went on after one: only what came since is counted.
   */
  done({ stopped, unfinished, calls = 0, usage }: LoopTurn, before?: LoopTurn): void {
    if (unfinished) return;
    const totalMs = this.passed();
    const { contextMs = totalMs, firstTextMs } = this;
    const toolCalls = calls - (before?.calls ?? 0);
    this.dependencies.timings.add({ totalMs, contextMs, firstTextMs, toolCalls });
    const details = [
      stopped && 'stopped',
      `context ${seconds(contextMs)}`,
      firstTextMs !== undefined && `first words ${seconds(firstTextMs)}`,
      `${toolCalls} tool ${toolCalls === 1 ? 'call' : 'calls'}`,
      usage &&
        `${usage.prompt - (before?.usage?.prompt ?? 0)} + ${usage.completion - (before?.usage?.completion ?? 0)} tokens`,
    ].filter(Boolean);
    // The start of the id tells people apart in the log without saying who they are.
    const who = `${this.userId.slice(0, 4)}…`;
    this.client.logger.info(`Answered ${who} in ${seconds(totalMs)} (${details.join(', ')}).`);
  }

  private passed(): number {
    return this.dependencies.now() - this.began;
  }
}
