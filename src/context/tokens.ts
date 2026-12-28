/**
 * Upper estimate of the tokens of a text. No tokenizer for the model is published, so this counts three
 * bytes per token: more than English needs (about four) and about one per Chinese or Japanese character.
 *
 * @param text The text.
 * @returns The estimate.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 3);
}

/** Says what a text takes the way it is going to stand in the prompt. */
export type Cost = (text: string) => number;

const CUT = '\n… (cut to fit) …\n';

/** The start and the end of a text, a third and two thirds of what is kept, with a mark between them. */
function withoutMiddle(points: readonly string[], keep: number): string {
  const head = Math.floor(keep / 3);
  return `${points.slice(0, head).join('')}${CUT}${points.slice(points.length - (keep - head)).join('')}`;
}

/**
 * Cuts a long text in its middle. More is kept of its end, where a list of messages has its newest.
 *
 * @param text The text.
 * @param tokens The most it may take.
 * @param cost What a text takes; what {@link estimateTokens} counts when absent.
 * @returns The text, or its start and its end with a mark between them.
 */
export function cutMiddle(text: string, tokens: number, cost: Cost = estimateTokens): string {
  if (cost(text) <= tokens) return text;
  const points = Array.from(text);
  let keep = Math.min(points.length, Math.max(0, tokens) * 3);
  let cut: string;
  do {
    keep = Math.floor(keep * 0.9);
    cut = withoutMiddle(points, keep);
  } while (keep > 0 && cost(cut) > tokens);
  return cut;
}

/**
 * Cuts a text in its middle by its length, so that every script is given the same room.
 *
 * @param text The text.
 * @param characters How many characters are kept of a longer one.
 * @returns The text, or its start and its end with a mark between them.
 */
export function cutMiddleTo(text: string, characters: number): string {
  const points = Array.from(text);
  return points.length <= characters ? text : withoutMiddle(points, characters);
}

/**
 * Cuts a long text at its end.
 *
 * @param text The text.
 * @param tokens The most it may take.
 * @param cost What a text takes; what {@link estimateTokens} counts when absent.
 * @returns The text, or its start with an ellipsis.
 */
export function cutEnd(text: string, tokens: number, cost: Cost = estimateTokens): string {
  if (cost(text) <= tokens) return text;
  let end = Math.min(text.length, Math.max(0, tokens) * 3);
  let cut: string;
  do {
    end = Math.floor(end * 0.9);
    // Half of an emoji is no character: a request that holds one can be refused.
    cut = `${text.slice(0, end).replace(/[\ud800-\udbff]$/, '')}…`;
  } while (end > 0 && cost(cut) > tokens);
  return cut;
}
