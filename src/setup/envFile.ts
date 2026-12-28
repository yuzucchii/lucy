import { randomUUID } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { Refusal } from '../refusal';

/** The settings file. */
export const ENV_FILE = '.env';
/** What a new one is made from. */
const EXAMPLE_FILE = '.env.example';
/** Readable and writable for its owner, and nothing for anybody else. */
const OWNER_ONLY = 0o600;

/** The settings file as it was found. */
export interface EnvFile {
  /** Where it is written to: the file itself, also when `.env` is a link to it. */
  path: string;
  /** Whether it is there already. Otherwise `text` is that of the example. */
  exists: boolean;
  /** Its text. */
  text: string;
}

function readText(path: string): string {
  const bytes = readFileSync(path);
  const text = bytes.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(bytes)) {
    throw new Refusal('.env is not saved as UTF-8 text, so I leave it alone. Save it as UTF-8 and start again.');
  }
  return text;
}

/**
 * Tells whether there is a settings file.
 *
 * @param folder The project folder.
 * @returns Whether there is. Throws a {@link Refusal} when it is a link to a file that is missing, as on a disk that is
 * not connected: a new file would take the place of the link, and the settings behind it would be forgotten.
 */
export function hasEnvFile(folder: string): boolean {
  const path = join(folder, ENV_FILE);
  if (existsSync(path)) return true;
  if (lstatSync(path, { throwIfNoEntry: false }) === undefined) return false;
  throw new Refusal(
    '.env is a link to a file that is not there. Bring that file back or remove the link, then start again.',
  );
}

/**
 * Reads the settings file, or what a new one is made from.
 *
 * @param folder The project folder.
 * @returns The file. Throws a {@link Refusal} when it cannot be used or there is nothing to start from.
 */
export function readEnvFile(folder: string): EnvFile {
  const path = join(folder, ENV_FILE);
  if (hasEnvFile(folder)) return { path: realpathSync(path), exists: true, text: readText(path) };
  const example = join(folder, EXAMPLE_FILE);
  if (!existsSync(example)) {
    throw new Refusal('There is no .env.example here. Run this in the folder of the bot.');
  }
  return { path, exists: false, text: readText(example) };
}

/**
 * Tells whether other users of this machine can get at a file. Windows does not say so in the file's mode.
 *
 * @param path The file.
 * @returns Whether they can.
 */
export function isOpenToOthers(path: string): boolean {
  return process.platform !== 'win32' && (statSync(path).mode & 0o077) !== 0;
}

/** Where the value of a setting stands in a text. */
interface ValuePlace {
  /** The setting. */
  name: string;
  /** Where its value begins. */
  start: number;
  /** Where its value ends, its quotes included and a comment behind it not. */
  end: number;
}

/** The start of a line that sets something: all up to the "=", the name in it, and the space behind it. */
const SETTING = /^([ \t]*(?:export[ \t]+)?([\w.-]+)[ \t]*=)([ \t]*)/;

/** Finds the values in the text of a settings file the way Node reads it: quoted ones may take several lines. */
function valuePlaces(text: string): ValuePlace[] {
  const places: ValuePlace[] = [];
  for (let at = 0; at < text.length; ) {
    const newline = text.indexOf('\n', at);
    const lineEnd = newline < 0 ? text.length : newline;
    const line = text.slice(at, lineEnd);
    at = lineEnd + 1;
    const [head, before = '', name = '', space = ''] = SETTING.exec(line) ?? [];
    if (head === undefined) continue;
    const lineStart = lineEnd - line.length;
    const valueStart = lineStart + head.length;
    const quote = /^["'`]/.exec(line.slice(head.length))?.[0];
    const closing = quote === undefined ? -1 : text.indexOf(quote, valueStart + 1);
    if (closing >= 0) {
      places.push({ name, start: valueStart, end: closing + 1 });
      const next = text.indexOf('\n', closing);
      at = next < 0 ? text.length : next + 1;
      continue;
    }
    const value = line.slice(head.length).replace(/#.*$/s, '').trimEnd();
    // The space between an empty value and a comment stays behind the new value.
    const start = value ? valueStart : valueStart - space.length;
    places.push({ name, start, end: value ? valueStart + value.length : lineStart + before.length });
  }
  return places;
}

/** A value as it is written into the file, in quotes when it would be read otherwise without them. */
function written(value: string): string {
  if (/^[^\s#"'`\\]*$/.test(value)) return value;
  const quote = ["'", '`'].find((mark: string): boolean => !value.includes(mark));
  if (quote === undefined) throw new Refusal('A value holds both kinds of quotes, so it cannot be written to .env.');
  return `${quote}${value}${quote}`;
}

/**
 * Sets some settings in the text of a settings file. All else stays as it is, to the byte.
 *
 * @param text The text.
 * @param changes The new values by the names of their settings.
 * @returns The new text. Throws a {@link Refusal} when a setting would be read otherwise than it should.
 */
export function withSettings(text: string, changes: ReadonlyMap<string, string>): string {
  const lineEnd = text.includes('\r\n') ? '\r\n' : '\n';
  let changed = text;
  for (const [name, value] of changes) {
    // Of a setting that stands there twice, the last one counts.
    const place = valuePlaces(changed).findLast((found: ValuePlace): boolean => found.name === name);
    if (place) {
      changed = `${changed.slice(0, place.start)}${written(value)}${changed.slice(place.end)}`;
    } else {
      const gap = changed === '' || changed.endsWith('\n') ? '' : lineEnd;
      changed = `${changed}${gap}${name}=${written(value)}${lineEnd}`;
    }
  }
  const expected = { ...parseEnv(text), ...Object.fromEntries(changes) };
  const read = parseEnv(changed);
  const wrong = Object.keys(expected).filter((name: string): boolean => read[name] !== expected[name]);
  if (wrong.length) {
    // In a file that is read wrongly a key may stand where a name should: only names that were given here are repeated.
    const given = wrong.filter((name: string): boolean => changes.has(name));
    const named = given.length < wrong.length ? [...given, 'another setting'] : given;
    throw new Refusal(
      `I left .env alone, because ${named.join(' and ')} would be read wrongly. Look for an empty setting with spaces behind its "=" and for a quote that is not closed, then start again.`,
    );
  }
  return changed;
}

/**
 * Writes the settings file so that at every moment either the old or the new one is there, readable for its owner
 * alone.
 *
 * @param file The file as it was read.
 * @param text Its new text.
 * @returns Nothing. Throws a {@link Refusal} when somebody else changed the file in the meantime.
 */
export function writeEnvFile(file: EnvFile, text: string): void {
  if (existsSync(file.path) !== file.exists || (file.exists && readText(file.path) !== file.text)) {
    throw new Refusal('.env was changed by something else in the meantime, so I left it alone. Please start again.');
  }
  const draft = `${file.path}.${randomUUID()}`;
  try {
    writeFileSync(draft, text, { flag: 'wx', mode: OWNER_ONLY, flush: true });
    renameSync(draft, file.path);
  } catch (error) {
    rmSync(draft, { force: true });
    throw error;
  }
}
