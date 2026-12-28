import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { z } from 'zod';

/** Ready-made personalities: one Markdown file each, with a header that introduces it to the owner. */

/** The file of the folder that says how to add one, and is none. */
const README = 'README.md';

/**
 * What a file may be called, without its `.md`. The name goes into the custom id of a button, which holds 100
 * characters.
 */
export const CHARACTER_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** One line of a header, no longer than the place in Discord where it is shown. */
const line = (max: number): z.ZodString => z.string().min(1).max(max);

const headerSchema = z.strictObject({
  name: line(50),
  tagline: line(100),
  asks: line(200),
  answers: line(500),
});

/** Something said to a character, and what it answers. */
export interface SampleExchange {
  /** What someone writes. */
  asks: string;
  /** What the character answers. */
  answers: string;
}

/** A personality the owner can choose. */
export interface Character {
  /** What names it in menus and buttons: its file's name without `.md`. */
  id: string;
  /** What the owner calls it. The bot keeps its own name. */
  name: string;
  /** What it is like, in one line. */
  tagline: string;
  /** How it sounds; none for the starter, whose file has no header. */
  sample?: SampleExchange;
  /** The personality itself. */
  text: string;
}

/** A file that was left out. */
export interface UnreadableCharacter {
  /** Its name, or that of the folder when that cannot be read. */
  file: string;
  /** What is wrong with it, for the log. */
  reason: string;
}

/** What a folder of ready-made personalities holds. */
export interface CharacterFolder {
  /** Those that can be used, in the order of their files' names. */
  characters: Character[];
  /** Those that were left out. */
  unreadable: UnreadableCharacter[];
}

const FILE = /^---\n(?<header>[\s\S]*?)\n---\n(?<text>[\s\S]*)$/;

/** Reads the `key: value` lines of a header. */
function fieldsOf(header: string): Map<string, string> {
  const fields = new Map<string, string>();
  for (const written of header.split('\n').filter((text: string): boolean => text.trim() !== '')) {
    const { key, value } = /^(?<key>\w+):(?<value>.*)$/.exec(written)?.groups ?? {};
    if (key === undefined || value === undefined) throw new Error(`"${written}" in its header is not "key: value".`);
    if (fields.has(key)) throw new Error(`Its header has "${key}" twice.`);
    fields.set(key, value.trim());
  }
  return fields;
}

/**
 * Reads one ready-made personality: a header of `key: value` lines between `---` lines, then the text.
 *
 * @param id The file's name without `.md`.
 * @param source What the file holds.
 * @param maxChars The most characters its text may have.
 * @returns The personality. Throws, saying why, when it cannot be used.
 */
export function parseCharacter(id: string, source: string, maxChars: number): Character {
  if (!CHARACTER_ID.test(id)) throw new Error('Its name may have small letters, digits and hyphens only, 40 at most.');
  // Some editors put an invisible mark at the start of a file.
  const { header, text } = FILE.exec(source.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n'))?.groups ?? {};
  if (header === undefined || text === undefined) throw new Error('It does not start with a header between --- lines.');
  const parsed = headerSchema.safeParse(Object.fromEntries(fieldsOf(header)));
  if (!parsed.success) throw new Error(`Its header is wrong: ${z.prettifyError(parsed.error)}`);
  const personality = z
    .string()
    .trim()
    .min(1, 'It has no text below its header.')
    .max(maxChars, `Its text has more than ${maxChars} characters.`)
    .safeParse(text);
  if (!personality.success) throw new Error(z.prettifyError(personality.error));
  const { name, tagline, asks, answers } = parsed.data;
  return { id, name, tagline, sample: { asks, answers }, text: personality.data };
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * Reads every ready-made personality of a folder. One that cannot be read is left out and named, so that a slip in one
 * file takes nothing from the others.
 *
 * @param folder The folder with the `.md` files.
 * @param maxChars The most characters the text of one may have.
 * @returns The personalities, and what was left out.
 */
export async function loadCharacters(folder: string, maxChars: number): Promise<CharacterFolder> {
  let names: string[];
  try {
    names = await readdir(folder);
  } catch (error) {
    return { characters: [], unreadable: [{ file: `${basename(folder)}/`, reason: reasonOf(error) }] };
  }
  const files = names
    .filter((file: string): boolean => file.endsWith('.md') && !file.startsWith('.') && file !== README)
    .sort();
  const read = await Promise.all(
    files.map(async (file: string): Promise<Character | UnreadableCharacter> => {
      try {
        return parseCharacter(basename(file, '.md'), await readFile(join(folder, file), 'utf8'), maxChars);
      } catch (error) {
        return { file, reason: reasonOf(error) };
      }
    }),
  );
  return {
    characters: read.flatMap((one: Character | UnreadableCharacter): Character[] => ('id' in one ? [one] : [])),
    unreadable: read.flatMap((one: Character | UnreadableCharacter): UnreadableCharacter[] =>
      'file' in one ? [one] : [],
    ),
  };
}
