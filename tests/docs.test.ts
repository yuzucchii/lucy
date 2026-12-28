import { readdirSync, readFileSync, statSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import {
  DEFAULT_BASH_PROFILE_PATH,
  DEFAULT_DATA_POLICY,
  DEFAULT_DATABASE_PATH,
  DEFAULT_MODEL_FALLBACKS,
  DEFAULT_MODEL_ID,
  DEFAULT_REASONING_EFFORT,
  DEFAULT_SOUL_PATH,
  DEFAULT_STATUS_TEXT,
  DEFAULT_TOOL_REASONING_EFFORT,
  DEFAULT_TRANSCRIBE_MODEL_ID,
} from '../src/config';
import { type KnownCommands, knownCommands } from './knownCommands';

const ROOT = resolve(__dirname, '..');
/** The page that has a line for every other one. */
const INDEX = 'docs/README.md';
/** The page with all settings. */
const SETTINGS = 'docs/setup.md';

/** The pages somebody reads who uses, hosts or changes the bot. */
const PAGES: readonly string[] = [
  'README.md',
  'CHANGELOG.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'souls/README.md',
  ...readdirSync(resolve(ROOT, 'docs'), { recursive: true, encoding: 'utf8' })
    .filter((path: string): boolean => path.endsWith('.md'))
    .map((path: string): string => `docs/${path.replaceAll('\\', '/')}`),
];

/** A page as these tests look at it. */
interface Page {
  /** Its text without the blocks of code. */
  text: string;
  /** The lines in its blocks of code. */
  code: readonly string[];
}

/** Reads a page. Its blocks of code are taken out, because nothing in them is a link or a heading. */
function read(file: string): Page {
  const code: string[] = [];
  const text = readFileSync(resolve(ROOT, file), 'utf8').replace(
    /^(?<indent> *)```.*\n(?<block>[\s\S]*?)^\k<indent>```$/gm,
    (_: string, indent: string, block: string): string => {
      code.push(...block.split('\n').map((line: string): string => line.trim()));
      return indent;
    },
  );
  return { text, code };
}

const pages: ReadonlyMap<string, Page> = new Map(PAGES.map((file: string): [string, Page] => [file, read(file)]));

/** What stands between backticks in a text, each on one line. */
function spansOf(text: string): string[] {
  return [...text.matchAll(/(?<!`)(?<marks>`+)(?!`)(?<code>[\s\S]*?)(?<!`)\k<marks>(?!`)/g)].map(
    ({ groups }: RegExpExecArray): string => (groups?.code ?? '').replace(/\s+/g, ' ').trim(),
  );
}

/** Where the links of a page lead, those to the web left out. */
function linksOf({ text }: Page): string[] {
  return [...text.matchAll(/\]\((?<target>[^)\s]+)\)/g)]
    .map(({ groups }: RegExpExecArray): string => groups?.target ?? '')
    .filter((target: string): boolean => !target.startsWith('https://'));
}

/** The names under which the headings of a page can be linked to, as GitHub makes them. */
function anchorsOf({ text }: Page): Set<string> {
  const anchors = new Set<string>();
  for (const { groups } of text.matchAll(/^#{1,6} (?<heading>.+)$/gm)) {
    const name = (groups?.heading ?? '')
      .replace(/\[(?<words>[^\]]*)\]\([^)]*\)/g, '$<words>')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s/g, '-');
    let anchor = name;
    for (let i = 1; anchors.has(anchor); i++) anchor = `${name}-${i}`;
    anchors.add(anchor);
  }
  return anchors;
}

/** The file or folder a link on a page leads to, and the heading in it; the page itself when only a heading is named. */
function targetOf(page: string, link: string): { path: string; heading: string } {
  const [path = '', heading = ''] = link.split('#');
  return { path: path === '' ? page : posix.join(posix.dirname(page), path), heading };
}

/** Whether a link on a page leads somewhere. */
function leads(page: string, link: string): boolean {
  const { path, heading } = targetOf(page, link);
  if (!statSync(resolve(ROOT, path), { throwIfNoEntry: false })) return false;
  return heading === '' || anchorsOf(pages.get(path) ?? read(path)).has(heading);
}

/** The rows of the tables on the page of settings, by the setting they are about. */
function settingRows(): Map<string, string> {
  const { text } = read(SETTINGS);
  return new Map(
    [...text.matchAll(/^\| `(?<name>[A-Z_]+)` \|.*$/gm)].map((row: RegExpExecArray): [string, string] => [
      row.groups?.name ?? '',
      row[0],
    ]),
  );
}

describe('the documents', () => {
  let known: KnownCommands;
  beforeAll(async () => {
    known = await knownCommands();
  });

  test.each(PAGES)('%s leads only to files that are there and to headings they have', (file: string) => {
    const page = pages.get(file) ?? read(file);

    expect(linksOf(page).filter((link: string): boolean => !leads(file, link))).toEqual([]);
  });

  test('all stand in the index', () => {
    const linked = new Set(linksOf(read(INDEX)).map((link: string): string => targetOf(INDEX, link).path));
    const missing = PAGES.filter((file: string): boolean => file !== INDEX && !linked.has(file));

    expect(missing).toEqual([]);
  });

  test.each(PAGES)('%s names only commands that the bot has, with options they take', (file: string) => {
    const { text, code } = pages.get(file) ?? read(file);
    const mistakes = [...spansOf(text), ...code]
      .filter((written: string): boolean => /^\/[a-z]+(?: |$)/.test(written))
      // `/access` alone stands for all that begins with it.
      .filter((written: string): boolean => !known.groups.has(written.slice(1)))
      .flatMap(known.mistakesIn);

    expect(mistakes).toEqual([]);
  });

  test('has every setting there is on one page, and none that there is not', () => {
    const settings = readFileSync(resolve(ROOT, '.env.example'), 'utf8').match(/^[A-Z_]+(?==)/gm) ?? [];

    expect(settings.length).toBeGreaterThan(0);
    expect([...settingRows().keys()].toSorted()).toEqual([...settings].toSorted());
  });

  test.each([
    ['BOT_STATUS', DEFAULT_STATUS_TEXT],
    ['MODEL_ID', DEFAULT_MODEL_ID],
    ['MODEL_FALLBACKS', DEFAULT_MODEL_FALLBACKS.join(',')],
    ['MODEL_REASONING_EFFORT', DEFAULT_REASONING_EFFORT],
    ['MODEL_TOOL_REASONING_EFFORT', DEFAULT_TOOL_REASONING_EFFORT],
    ['DATA_POLICY', DEFAULT_DATA_POLICY],
    ['TRANSCRIBE_MODEL_ID', DEFAULT_TRANSCRIBE_MODEL_ID],
    ['DATABASE_PATH', DEFAULT_DATABASE_PATH],
    ['SOUL_PATH', DEFAULT_SOUL_PATH],
    ['BASH_PROFILE_PATH', DEFAULT_BASH_PROFILE_PATH],
  ])('says what an empty %s stands for', (name: string, value: string) => {
    const whenEmpty = settingRows().get(name)?.split(' | ').at(-1);

    expect(whenEmpty).toContain(`\`${value}\``);
  });
});
