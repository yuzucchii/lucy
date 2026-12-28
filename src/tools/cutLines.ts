import { continued } from '../context/prompt/material';
import { cutMiddle, estimateTokens } from '../context/tokens';

/** Stands in the place of the lines that were left out. */
const GAP = '… (cut to fit) …';

/** How many lines from the first one on find room. */
function fitting(lines: readonly string[], tokens: number): number {
  let left = tokens;
  const tooMuch = lines.findIndex((line: string): boolean => {
    left -= estimateTokens(`${line}\n`);
    return left < 0;
  });
  return tooMuch === -1 ? lines.length : tooMuch;
}

/** A line without its middle. What follows the gap is indented like the rest of a message. */
function cutLine(line: string, tokens: number): string {
  return continued(cutMiddle(line, tokens, (cut: string): number => estimateTokens(continued(cut))));
}

/**
 * Leaves out lines in the middle of a long text. More is kept of its end, where a list of messages has its newest. What
 * follows a gap is a whole line or is indented, so that no part of a member's text passes for a line of the tool or for
 * the head of another message.
 *
 * @param text The text.
 * @param tokens The most it may take.
 * @returns The text, or its start and its end with a mark between them. A line that is too long by itself is cut in its
 *   middle as well.
 */
export function cutLines(text: string, tokens: number): string {
  if (estimateTokens(text) <= tokens) return text;
  const lines = text.split('\n');
  const room = tokens - estimateTokens(`${GAP}\n`);
  const end = lines.length - fitting(lines.toReversed(), Math.floor((room * 2) / 3));
  const kept = lines.slice(end);
  const forStart = room - estimateTokens(kept.join('\n'));
  const start = fitting(lines.slice(0, end), forStart);
  const begin = lines.slice(0, start);
  const empty = forStart - estimateTokens(`${begin.join('\n')}\n`);
  // Where whole lines leave most of the room empty, the next one is very long: some of it says more than nothing.
  if (start === end || empty <= room / 2) return [...begin, GAP, ...kept].join('\n');
  const gap = start + 1 < end ? [GAP] : [];
  return [...begin, cutLine(lines[start], empty - 1), ...gap, ...kept].join('\n');
}
