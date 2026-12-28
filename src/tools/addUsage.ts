import type { TokenUsage } from '../llm/gateway';

/**
 * Adds what one turn of the model took to what was taken before it.
 *
 * @param before What the turns before it took, if anything is known of them.
 * @param turn What this one took, if the gateway said so.
 * @returns The sum. How many tokens came from a cache is left out only when neither says it.
 */
export function addUsage(before: TokenUsage | undefined, turn: TokenUsage | undefined): TokenUsage | undefined {
  if (!before || !turn) return before ?? turn;
  const counted = before.cached !== undefined || turn.cached !== undefined;
  return {
    prompt: before.prompt + turn.prompt,
    completion: before.completion + turn.completion,
    ...(counted ? { cached: (before.cached ?? 0) + (turn.cached ?? 0) } : {}),
  };
}
