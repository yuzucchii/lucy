const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
/** Must match the token characters of the FTS tables: letters, marks, numbers and private use. */
const TOKEN = /[\p{L}\p{M}\p{N}\p{Co}]+/gu;

/**
 * Lower case without Latin accents, so "Déjà" and "deja" are the same word.
 *
 * @param text Any text.
 * @returns The normalized text.
 */
export function normalize(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC').toLowerCase();
}

/**
 * Words of a text. Uses the Unicode segmenter so that scripts without spaces (Japanese, Thai) split too.
 *
 * @param text Any text.
 * @returns Its words, normalized, in order.
 */
export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  for (const { segment, isWordLike } of segmenter.segment(normalize(text))) {
    if (!isWordLike) continue;
    for (const match of segment.matchAll(TOKEN)) tokens.push(match[0]);
  }
  return tokens;
}

/** Words that say nothing about which message is meant, including the framing of a question to the bot. */
export const STOPWORDS: ReadonlySet<string> = new Set(
  (
    'a about after all also am an and any anyone are as at be because been before being but by can could did do does ' +
    'doing don for from get got had has have having he her here hers him his how i if in into is it its just know ' +
    'like me message messages mine more most my no not now of off on once one only or other our ours out over own ' +
    'please re said same say saying says she should so some someone somebody something tell than that the their ' +
    'theirs them then there these they thing things this those through time to today too under until up us very was ' +
    'we were what when where which while who whom why will with would you your yours find found show search quote ' +
    'exact exactly wrote write written posted post sent send mentioned mention talked talking remember earlier ' +
    'ago last yesterday week chat channel server bot s t m d ll ve'
  ).split(' '),
);

/**
 * Every string made by removing one character from the word.
 *
 * @param word The word.
 * @returns The distinct variants.
 */
export function deletions(word: string): string[] {
  const characters = [...word];
  const results = new Set<string>();
  for (let i = 0; i < characters.length; i++) {
    results.add(characters.slice(0, i).join('') + characters.slice(i + 1).join(''));
  }
  return [...results];
}

/**
 * Edit distance where swapping two neighbouring characters counts as one edit.
 *
 * @param a One word.
 * @param b The other.
 * @returns The fewest edits that turn one into the other.
 */
export function editDistance(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  let beforePrevious: number[] = [];
  let previous = Array.from({ length: y.length + 1 }, (_: unknown, j: number): number => j);
  for (let i = 1; i <= x.length; i++) {
    const current = [i];
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      let best = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) {
        best = Math.min(best, beforePrevious[j - 2] + 1);
      }
      current.push(best);
    }
    beforePrevious = previous;
    previous = current;
  }
  return previous[y.length];
}
