import { z } from 'zod';

/** A language as Discord names it, such as `de` or `pt-BR`. It may name one that did not exist when this was written. */
const localeSchema = z.string().regex(/^[a-z]{2,3}(?:-[a-z\d]{2,4})?$/i);

/** Discord tells the two ways of writing Chinese apart by country. */
const CHINESE: ReadonlyMap<string, string> = new Map([
  ['zh-CN', 'Simplified Chinese'],
  ['zh-TW', 'Traditional Chinese'],
]);

/** What Discord itself falls back to. */
const FALLBACK = 'en-US';

const names = new Intl.DisplayNames(['en'], { type: 'language' });

/** The languages a message is translated into. */
export interface TargetLanguages {
  /** The one of whoever asks, by its English name. */
  readonly target: string;
  /** The one of the server, for a message that is in the first one already. Absent when that is the same language. */
  readonly otherwise?: string;
}

function readLocale(locale: unknown): string | undefined {
  return localeSchema.safeParse(locale).data;
}

/** The language without its country: `en-GB` and `en-US` need no translation from one to the other. */
function languageOf(locale: string): string {
  return CHINESE.get(locale) ?? new Intl.Locale(locale).language;
}

function nameOf(locale: string): string {
  return CHINESE.get(locale) ?? names.of(locale) ?? locale;
}

/**
 * Says into which language a message is translated for someone.
 *
 * @param locale The language they have set in Discord, as the interaction says.
 * @param guildLocale That of the server, as the interaction says.
 * @returns The languages by their English names, which models know best.
 */
export function targetLanguages(locale: unknown, guildLocale: unknown): TargetLanguages {
  const server = readLocale(guildLocale);
  const own = readLocale(locale) ?? server ?? FALLBACK;
  const isOther = server !== undefined && languageOf(server) !== languageOf(own);
  return { target: nameOf(own), otherwise: isOther ? nameOf(server) : undefined };
}
