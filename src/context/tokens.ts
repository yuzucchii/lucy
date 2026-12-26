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
