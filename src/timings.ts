/** How long one answer took. */
export interface Timing {
  /** From the question to the whole answer, in milliseconds. */
  readonly totalMs: number;
  /** What of that it took to gather what the model is given, in milliseconds. */
  readonly contextMs: number;
  /** From the question to the first words, in milliseconds. Absent when the answer came in one piece. */
  readonly firstTextMs?: number;
  /** How many tools were called for it. */
  readonly toolCalls: number;
}

/** How long the latest answers took. */
export interface TimingSummary {
  /** How many answers it is about. */
  readonly count: number;
  /** The total time of the answer in the middle, in milliseconds. Absent while there is no answer. */
  readonly medianTotalMs?: number;
  /** The total time of the slowest answer, in milliseconds. Absent while there is no answer. */
  readonly slowestTotalMs?: number;
  /** The time to the first words of the answer in the middle, in milliseconds. Absent while no answer has one. */
  readonly medianFirstTextMs?: number;
}

/** How many answers are remembered. */
const KEPT = 200;

/** The number in the middle; between the two in the middle when their count is even. */
function median(numbers: readonly number[]): number | undefined {
  if (!numbers.length) return undefined;
  const sorted = [...numbers].sort((a: number, b: number): number => a - b);
  const middle = sorted.length / 2;
  return (sorted[Math.ceil(middle) - 1] + sorted[Math.floor(middle)]) / 2;
}

/** Remembers how long the latest answers took, until the bot stops. */
export class Timings {
  private readonly latest: Timing[] = [];

  /**
   * Remembers one answer. The oldest is forgotten once there are more than 200.
   *
   * @param timing How long it took.
   */
  add(timing: Timing): void {
    this.latest.push(timing);
    if (this.latest.length > KEPT) this.latest.shift();
  }

  /**
   * Sums up the answers that are remembered.
   *
   * @returns Their number and their times.
   */
  summary(): TimingSummary {
    const totals = this.latest.map(({ totalMs }: Timing): number => totalMs);
    const firstTexts = this.latest.flatMap(({ firstTextMs }: Timing): number[] =>
      firstTextMs === undefined ? [] : [firstTextMs],
    );
    return {
      count: totals.length,
      medianTotalMs: median(totals),
      slowestTotalMs: totals.length ? Math.max(...totals) : undefined,
      medianFirstTextMs: median(firstTexts),
    };
  }
}
