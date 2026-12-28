import { estimateTokens } from '../context/tokens';
import { cutLines } from './cutLines';

/** How far one request may go. */
export interface ToolLoopLimits {
  /** Turns in which the model may call tools. One more follows, in which it must answer. */
  steps: number;
  /** Tool calls in all. */
  calls: number;
  /** Estimated tokens of all tool results together. */
  resultTokens: number;
  /** Estimated tokens of one result. */
  tokensPerResult: number;
}

/** Below this no further result is worth fetching. */
const LEAST_RESULT_TOKENS = 200;

/** What is left of the limits of one request. */
export class ToolBudget {
  private steps: number;
  private calls: number;
  private tokens: number;

  /**
   * @param limits How far the request may go.
   */
  constructor(
    /** How far the request may go. */
    private readonly limits: ToolLoopLimits,
  ) {
    this.steps = limits.steps;
    this.calls = limits.calls;
    this.tokens = limits.resultTokens;
  }

  /** Whether no further call may be run. */
  get spent(): boolean {
    return this.calls <= 0 || this.tokens < LEAST_RESULT_TOKENS;
  }

  /** Whether the model has to answer in its next turn. */
  get mustAnswer(): boolean {
    return this.steps <= 0 || this.spent;
  }

  /** Counts a turn of the model. */
  countStep(): void {
    this.steps--;
  }

  /** Counts a call. */
  countCall(): void {
    this.calls--;
  }

  /**
   * Says whether calls can run at the same time without one of them being left with no room for its result.
   *
   * @param calls How many.
   * @returns Whether there is room for the least result of each.
   */
  holds(calls: number): boolean {
    return calls * LEAST_RESULT_TOKENS <= this.tokens;
  }

  /**
   * Says what the result of each of several calls may take when they run at the same time. {@link ToolBudget.fit} cuts
   * nothing of one that keeps to it, whatever the others give.
   *
   * @param calls How many.
   * @returns The estimated tokens.
   */
  share(calls: number): number {
    return Math.max(Math.min(this.limits.tokensPerResult, Math.floor(this.tokens / calls)), LEAST_RESULT_TOKENS);
  }

  /**
   * Cuts results to the room there is, and counts them. One that takes less than its share leaves the rest of it to
   * those that take more.
   *
   * @param results The results of all calls that ran at the same time.
   * @returns What the model is given of each.
   */
  fit(results: readonly string[]): string[] {
    const share = this.share(results.length);
    const needs = results.map((text: string): number => Math.min(estimateTokens(text), share));
    let behind = needs.reduce((sum: number, need: number): number => sum + need, 0);
    const fitted: string[] = [];
    for (const [index, text] of results.entries()) {
      behind -= needs[index];
      const content = cutLines(text, Math.max(Math.min(this.limits.tokensPerResult, this.tokens - behind), share));
      this.tokens -= estimateTokens(content);
      fitted.push(content);
    }
    return fitted;
  }
}
