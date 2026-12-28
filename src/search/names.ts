import { normalize, tokenize } from './text';

/** Small letters without accents and in plain letters, also for names written in fancy ones. */
function plain(name: string): string {
  return normalize(name.normalize('NFKC')).replace(/\s+/g, ' ').trim();
}

/** Only the letters and digits of a name, so that `wifi-help`, `Wifi help` and `💬wifi-help` are the same. */
function letters(name: string): string {
  return plain(name).replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
}

/** The words of a name, each with a space before it. */
function words(name: string): string {
  return tokenize(plain(name))
    .map((word: string): string => ` ${word}`)
    .join('');
}

/**
 * Says how well a name fits what was typed.
 *
 * @param typed What was typed.
 * @param name The name.
 * @returns 0 when they are the same in any capitals, 1 when their letters and digits are, 2 when words of the name begin
 *   with what was typed, and undefined when it is another name.
 */
function fit(typed: string, name: string): number | undefined {
  if (plain(name) === plain(typed)) return 0;
  if (letters(typed) === '') return undefined;
  if (letters(name) === letters(typed)) return 1;
  return words(typed) !== '' && words(name).includes(words(typed)) ? 2 : undefined;
}

/**
 * Finds whom or what someone means by a name.
 *
 * @param typed The name as they typed it.
 * @param candidates Everything it may mean.
 * @param namesOf Gives the names a candidate goes by.
 * @returns Those whose name fits best, which are several when they fit equally well. None when no name fits.
 */
export function findByName<T>(
  typed: string,
  candidates: readonly T[],
  namesOf: (candidate: T) => readonly string[],
): T[] {
  if (plain(typed) === '') return [];
  const fits = candidates.map((candidate: T): number =>
    Math.min(...namesOf(candidate).map((name: string): number => fit(typed, name) ?? Infinity)),
  );
  const best = Math.min(...fits);
  return best === Infinity ? [] : candidates.filter((_: T, i: number): boolean => fits[i] === best);
}
