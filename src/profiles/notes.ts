import { personName } from '../context/prompt/material';
import { estimateTokens } from '../context/tokens';
import type { Detail } from './detail';
import type { ProfileStore } from './profileStore';
import { type Audience, visibleDetails } from './visibility';

/** Someone an answer may be about. */
export interface Person {
  /** Their user id. */
  id: string;
  /** The name the model knows them by. */
  name: string;
}

/**
 * What the model is told about the people of a question: only what everyone who sees the answer may see.
 *
 * @param profiles The profiles.
 * @param people Whom the question is about, the most important first. Someone named twice is noted once.
 * @param audience Who will see the answer.
 * @param tokens The most tokens the notes may take.
 * @returns One line per detail; empty when there is nothing to tell.
 */
export async function profileNotes(
  profiles: ProfileStore,
  people: readonly Person[],
  audience: Audience,
  tokens: number,
): Promise<string> {
  const lines: string[] = [];
  const seen = new Set<string>();
  let space = tokens;
  for (const { id, name } of people) {
    if (seen.has(id)) continue;
    seen.add(id);
    // The newest first, so that they are what is kept when the space runs out.
    for (const detail of visibleDetails(await profiles.read(id), audience).reverse()) {
      const line = describe(name, detail);
      const cost = estimateTokens(line) + 1;
      if (cost > space) return lines.join('\n');
      space -= cost;
      lines.push(line);
    }
  }
  return lines.join('\n');
}

function describe(name: string, { category, text, date }: Detail): string {
  return `${personName(name)} (${category}, ${date}): ${text}`;
}
