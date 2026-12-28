import { continued, quotedName } from '../context/prompt/material';
import { cutEnd, estimateTokens } from '../context/tokens';
import type { KnowledgeNote } from '../models/knowledgeNote';

/** What stands before the titles of the notes that are not shown. */
const OTHERS = 'Other notes, whose text comes with a question that names them:';

/** The line that names other notes: as many as fit, and how many more there are. Empty when none fits. */
function othersLine(others: readonly KnowledgeNote[], fits: (line: string) => boolean): string {
  let line = '';
  const titles: string[] = [];
  for (const { title } of others) {
    titles.push(quotedName(title));
    const more = others.length - titles.length;
    const longer = `${OTHERS} ${titles.join(', ')}${more ? ` and ${more} more` : ''}`;
    if (!fits(longer)) break;
    line = longer;
  }
  return line;
}

/**
 * Writes notes for the model: as many as fit, and in a last line the titles of the others.
 *
 * @param fitting The notes that fit the question, the best first.
 * @param all All notes of the server, those that fit among them.
 * @param tokens The most estimated tokens the text may take.
 * @returns The text. The best note is cut at its end when it does not fit whole.
 */
export function notesForPrompt(
  fitting: readonly KnowledgeNote[],
  all: readonly KnowledgeNote[],
  tokens: number,
): string {
  const lines: string[] = [];
  const shown = new Set<KnowledgeNote>();
  const fits = (line: string): boolean => estimateTokens([...lines, line].join('\n')) <= tokens;
  for (const [rank, note] of fitting.entries()) {
    const { title, text } = note;
    const start = `${title}: `;
    // Its further lines are set in, so that none of them passes for another note.
    const whole = `${start}${continued(text)}`;
    const line = rank === 0 ? cutEnd(whole, tokens) : whole;
    if (!line.startsWith(start) || !fits(line)) continue;
    lines.push(line);
    shown.add(note);
  }
  const others = [...new Set([...fitting, ...all])].filter((note: KnowledgeNote): boolean => !shown.has(note));
  const last = othersLine(others, fits);
  return [...lines, ...(last ? [last] : [])].join('\n');
}
