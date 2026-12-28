import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { beforeAll, describe, expect, test } from 'vitest';
import { z } from 'zod';
import {
  DEFAULT_MODEL_FALLBACKS,
  DEFAULT_MODEL_ID,
  SOUL_EXAMPLE_FILE,
  SOUL_MAX_CHARS,
  SOULS_FOLDER,
} from '../src/config';
import { readEnv } from '../src/env';
import { type Character, loadCharacters } from '../src/souls';
import { type KnownCommands, knownCommands } from './knownCommands';

const ROOT = resolve(__dirname, '..');
const PAGE = 'site/index.html';
const WORKFLOW = '.github/workflows/site.yml';
/** The picture that is shown where somebody passes on a link to the page. */
const PREVIEW = 'assets/social.png';

/** The page stays below this many bytes, so that it is there at once on a phone too. */
const MOST_BYTES = 250_000;

/** Elements that load or run something, ask for something, or move without asking who wants that. */
const UNWANTED = /^(?:script|iframe|frame|object|embed|base|img|picture|video|audio|source|track|image|feImage|foreignObject|form|input|button|select|textarea|animate\w*|set)$/;

/** Attributes that load or run something. The other one that names an address, `href`, is looked at by itself. */
const UNWANTED_ATTRIBUTE = /^(?:on\w+|src\w*|poster|data|background|ping|action|formaction|manifest|xlink:href)$/;

function read(file: string): string {
  return readFileSync(join(ROOT, file), 'utf8');
}

/** Whether something is a file of the project, and not a folder. */
function isFile(path: string): boolean {
  return statSync(join(ROOT, path), { throwIfNoEntry: false })?.isFile() ?? false;
}

/** An element of the page, as far as these tests look at it. */
interface PageElement {
  /** What it is, such as `a`. */
  readonly name: string;
  /** What its tag says. An attribute without a value is empty. */
  readonly attributes: ReadonlyMap<string, string>;
  /** The elements it stands in, the outermost first. */
  readonly around: readonly PageElement[];
  /** Its text, with that of the elements in it. */
  text: string;
}

/** Elements without an end tag. */
const ENDLESS: ReadonlySet<string> = new Set(['br', 'hr', 'link', 'meta']);

/** The next tag, or the text up to it. */
const PIECE =
  /<(?<end>\/?)(?<name>[a-z][\w\-]*)(?<attributes>(?:\s+[\w:\-]+(?:="[^"]*")?)*)\s*(?<closed>\/?)>|(?<text>[^<]+)|</gi;

const CHARACTERS: ReadonlyMap<string, string> = new Map([
  ['&nbsp;', ' '],
  ['&lt;', '<'],
  ['&gt;', '>'],
  ['&amp;', '&'],
]);

/** A text as one reads it: its characters written out, and each stretch of white space as one space. */
function decoded(text: string): string {
  const written = text.replace(/&#?\w+;/g, (name: string): string => {
    const character = CHARACTERS.get(name);
    if (character === undefined) throw new Error(`These tests do not know ${name}.`);
    return character;
  });
  return written.replace(/\s+/g, ' ');
}

function attributesOf(tag: string): Map<string, string> {
  const attributes = new Map<string, string>();
  for (const { groups } of tag.matchAll(/(?<name>[\w:\-]+)(?:="(?<value>[^"]*)")?/g)) {
    const { name = '', value = '' } = groups ?? {};
    if (attributes.has(name)) throw new Error(`A tag has "${name}" twice.`);
    attributes.set(name, decoded(value));
  }
  return attributes;
}

/**
 * Reads the elements of a page, in order. It takes only what is written cleanly, every element ended where it has to
 * and every value in double quotes, because a browser would guess at the rest without saying so.
 */
function readPage(html: string): PageElement[] {
  const elements: PageElement[] = [];
  const open: PageElement[] = [];
  const written = html.replace('<!doctype html>', '').replace(/<!--[\s\S]*?-->/g, '');
  for (const { groups } of written.matchAll(PIECE)) {
    const { end, name, attributes = '', closed, text } = groups ?? {};
    const inner = open.at(-1);
    if (text !== undefined) {
      for (const element of open) element.text += decoded(text);
    } else if (name === undefined) {
      throw new Error(`In <${inner?.name}> a "<" begins no tag.`);
    } else if (end) {
      if (inner?.name !== name) throw new Error(`</${name}> stands where <${inner?.name}> has to end.`);
      open.pop();
    } else {
      const element = { name, attributes: attributesOf(attributes), around: [...open], text: '' };
      elements.push(element);
      if (closed) {
        // Only in a drawing: elsewhere a browser passes over the slash and takes all that follows into the element.
        const isDrawn = name === 'svg' || open.some((outer: PageElement): boolean => outer.name === 'svg');
        if (!isDrawn) throw new Error(`<${name}/> does not end itself.`);
      } else if (!ENDLESS.has(name)) {
        open.push(element);
      }
    }
  }
  if (open.length) throw new Error(`<${open.at(-1)?.name}> has no end.`);
  return elements;
}

const html = read(PAGE);
const elements = readPage(html);
const styles = /<style>(?<rules>[\s\S]*?)<\/style>/.exec(html)?.groups?.rules ?? '';

function all(...names: string[]): PageElement[] {
  return elements.filter(({ name }: PageElement): boolean => names.includes(name));
}

/** The only element of its name. */
function only(name: string): PageElement {
  const [first, ...more] = all(name);
  if (!first || more.length) throw new Error(`The page has ${first ? 'more than one' : 'no'} <${name}>.`);
  return first;
}

function textsOf(name: string): string[] {
  return all(name).map(({ text }: PageElement): string => text.trim());
}

/** What the elements that have an attribute say in it. */
function valuesOf(attribute: string, among: readonly PageElement[] = elements): string[] {
  return among.flatMap(({ attributes }: PageElement): string[] => {
    const value = attributes.get(attribute);
    return value === undefined ? [] : [value];
  });
}

/** What the page says to somebody who reads it. */
const words = only('body').text;

const isLink = ({ name }: PageElement): boolean => name === 'a';

/** Where the links of a page lead: to places on itself, and away from it. */
function linksOf(page: readonly PageElement[]): { places: string[]; away: string[] } {
  const links = valuesOf('href', page.filter(isLink));
  const isPlace = (link: string): boolean => link.startsWith('#');
  return { places: links.filter(isPlace), away: links.filter((link: string): boolean => !isPlace(link)) };
}

/** What a page gives as its picture for previews. */
function previewsOf(page: readonly PageElement[]): string[] {
  const isPreview = ({ attributes }: PageElement): boolean => attributes.get('property') === 'og:image';
  return valuesOf('content', page.filter(isPreview));
}

/** A rule of the styles that holds others, such as a media query, from its name to its last bracket. */
function ruleOf(name: string): string {
  const start = styles.indexOf(`${name} {`);
  if (start < 0) throw new Error(`The styles have no ${name}.`);
  let depth = 0;
  for (let at = styles.indexOf('{', start); at < styles.length; at++) {
    if (styles[at] === '{') depth++;
    if (styles[at] === '}') depth--;
    if (depth === 0) return styles.slice(start, at + 1);
  }
  throw new Error(`${name} has no end.`);
}

describe('the page', () => {
  test('is one file that loads nothing, runs nothing and asks for nothing', () => {
    const names = elements.map(({ name }: PageElement): string => name);
    const attributes = elements.flatMap((element: PageElement): string[] => [...element.attributes.keys()]);
    const used = valuesOf('href', elements.filter((element: PageElement): boolean => !isLink(element)));
    const rules = elements.filter((element: PageElement): boolean => element.attributes.has('http-equiv'));

    expect(names.filter((name: string): boolean => UNWANTED.test(name))).toEqual([]);
    expect(attributes.filter((name: string): boolean => UNWANTED_ATTRIBUTE.test(name))).toEqual([]);
    // The icon, and drawings that are used more than once.
    expect(used.filter((address: string): boolean => !/^(?:data:|#)/.test(address))).toEqual([]);
    expect(html.match(/url\((?!#)|@import|image-set/g)).toBeNull();
    // The name of the language that drawings are written in looks like an address, but nobody goes there.
    expect(html.replace("xmlns='http://www.w3.org/2000/svg'", '')).not.toContain('//');
    // Whatever slips in all the same, the browser refuses.
    expect(valuesOf('content', rules)).toEqual([
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    ]);
  });

  test('stays small', () => {
    expect(statSync(join(ROOT, PAGE)).size).toBeLessThan(MOST_BYTES);
  });

  test('leads only to files of the project and to places that are on it', () => {
    const ids = valuesOf('id');
    const { places, away } = linksOf(elements);
    const pointed = [
      ...places,
      ...valuesOf('aria-labelledby').map((id: string): string => `#${id}`),
      // What the drawings are made of: parts, colours and cut-outs.
      ...valuesOf('href', all('use')),
      ...[...html.matchAll(/url\((?<id>#[^)]*)\)/g)].map(({ groups }: RegExpExecArray): string => groups?.id ?? ''),
    ];

    expect(new Set(ids).size).toBe(ids.length);
    expect(places.length).toBeGreaterThan(0);
    expect(pointed.filter((place: string): boolean => !ids.includes(place.slice(1)))).toEqual([]);
    expect(away.length).toBeGreaterThan(0);
    // To files and not to headings in them: those are rewritten more often than files are moved.
    expect(away.filter((link: string): boolean => !/^\.\.\/[^#?]+$/.test(link) || !isFile(join('site', link)))).toEqual([]);
    expect(previewsOf(elements)).toEqual([`../${PREVIEW}`]);
    expect(isFile(PREVIEW)).toBe(true);
  });

  test('has a text for every picture, or hides it from those who listen', () => {
    const isHidden = ({ attributes }: PageElement): boolean => attributes.get('aria-hidden') === 'true';
    const pictures = all('svg').filter(({ around }: PageElement): boolean =>
      around.every(({ name }: PageElement): boolean => name !== 'svg'),
    );
    const silent = pictures.filter((picture: PageElement): boolean => {
      const { attributes, around } = picture;
      const isNamed = attributes.get('role') === 'img' && Boolean(attributes.get('aria-label'));
      return !isNamed && ![...around, picture].some(isHidden);
    });

    expect(pictures.length).toBeGreaterThan(0);
    expect(silent).toEqual([]);
    // What is hidden must not take the focus either: whoever listens would be nowhere.
    expect(elements.filter(isLink).filter(({ around }: PageElement): boolean => around.some(isHidden))).toEqual([]);
  });

  test('can be listened to: it says its language, its parts have names and its headings are in order', () => {
    const levels = elements.flatMap(({ name }: PageElement): number[] => (/^h\d$/.test(name) ? [Number(name[1])] : []));
    const named = all('nav', 'section').map(
      ({ attributes }: PageElement): string => attributes.get('aria-label') ?? attributes.get('aria-labelledby') ?? '',
    );

    expect(only('html').attributes.get('lang')).toBe('en');
    expect(only('title').text).toContain('Lucy');
    expect([only('header'), only('main'), only('footer')]).toHaveLength(3);
    expect(only('h1').text).toContain('Lucy');
    expect(levels[0]).toBe(1);
    expect(levels.filter((level: number, i: number): boolean => level > (levels[i - 1] ?? 0) + 1)).toEqual([]);
    expect(named).not.toContain('');
    expect(new Set(named).size).toBe(named.length);
  });

  test('moves only for those who did not ask for less of it', () => {
    const moving = ruleOf('@media (prefers-reduced-motion: no-preference)');

    expect(moving).toContain('animation:');
    expect(styles.replace(moving, '')).not.toMatch(/(?:animation|transition)[\w\-]*:(?! none)|scroll-behavior/);
  });

  test('calls Lucy nothing that it is not, and says no big words', () => {
    // Nobody can add somebody else's Lucy to their server, and no licence has been chosen.
    expect(words).not.toMatch(/add to discord|open.?source|free software/i);
    expect(words).not.toMatch(/supercharge|seamless|unleash|powered by|revolutioni|effortless|game.?chang/i);
  });
});

describe('what the page says of the bot', () => {
  let known: KnownCommands;
  let characters: Character[];

  beforeAll(async () => {
    known = await knownCommands();
    ({ characters } = await loadCharacters(join(ROOT, SOULS_FOLDER), SOUL_MAX_CHARS));
  });

  test('names only commands that it has, with options that they take', () => {
    const named = textsOf('code').filter((text: string): boolean => text.startsWith('/'));
    const rest = readPage(html.replace(/<code\b[\s\S]*?<\/code>/g, ''));

    expect(named.length).toBeGreaterThan(0);
    expect(named.flatMap(known.mistakesIn)).toEqual([]);
    // All of them are marked as code. One that is not would not have been looked at.
    expect(rest.find(({ name }: PageElement): boolean => name === 'body')?.text).not.toMatch(/(?<![\w.])\/[a-z]/);
  });

  test.each([
    ['a command it does not have', '/invite'],
    ['a part it does not have', '/access give who:@sam'],
    ['only a part of a command', '/access'],
    ['an option it does not have', '/catchup until:monday'],
    ['a choice there is not', '/access add who:@sam level:owner'],
    ['a number that is too small', '/access add who:@sam level:member questions:0'],
    ['a person without a mark', '/access add who:sam level:member'],
    ['something else than yes or no', '/ask question:why? private:maybe'],
    ['an option without a value', '/spawn task:'],
    ['an option left out that it needs', '/access add who:@sam for:7 days'],
  ])('would be caught naming %s', (_: string, written: string) => {
    expect(known.mistakesIn(written)).toHaveLength(1);
  });

  test('names only entries that the menu of a message has', () => {
    const named = all('strong')
      .filter(({ around }: PageElement): boolean =>
        around.some(({ attributes }: PageElement): boolean => attributes.get('class') === 'menu'),
      )
      .map(({ text }: PageElement): string => text);

    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((name: string): boolean => !known.menus.includes(name))).toEqual([]);
  });

  test('lets every character that comes with it speak under its own name, word for word as its file has it', () => {
    const files = new Map([
      [SOUL_EXAMPLE_FILE, 'Starter'],
      ...characters.map(({ id, name }: Character): [string, string] => [`${SOULS_FOLDER}/${id}.md`, name]),
    ]);
    const quotes = elements
      .filter(({ attributes }: PageElement): boolean => attributes.has('data-soul'))
      .map(({ attributes, around, text }: PageElement) => ({
        file: attributes.get('data-soul') ?? '',
        asks: attributes.get('data-asks') ?? '',
        answers: text,
        // The item of the list, or the figure, that holds the quote and the name.
        shown: around.findLast(({ name }: PageElement): boolean => name === 'li' || name === 'figure')?.text ?? '',
      }));
    type Quote = (typeof quotes)[number];
    const greets = quotes.filter(({ asks }: Quote): boolean => asks === 'hey').map(({ file }: Quote): string => file);

    expect(greets.toSorted()).toEqual([...files.keys()].toSorted());
    expect(words).toContain('Six characters come with Lucy.');
    expect(files.size).toBe(6);
    for (const { file, asks, answers, shown } of quotes) {
      // The files have the quotes and apostrophes of a keyboard, the page those of a book.
      expect(read(file)).toContain(`"${asks}" → "${answers.replaceAll('’', "'")}"`);
      expect(words).toContain(asks);
      expect(shown.replace(answers, '')).toContain(files.get(file));
    }
  });

  test('names only settings, scripts, models and a version of Node.js that are right', () => {
    const { scripts, engines } = z
      .object({ scripts: z.record(z.string(), z.string()), engines: z.object({ node: z.string() }) })
      .parse(JSON.parse(read('package.json')));
    const codes = textsOf('code');
    const settings = codes.flatMap((text: string): [string, string][] => {
      const { name, value } = /^(?<name>[A-Z_]+)=(?<value>.+)$/.exec(text)?.groups ?? {};
      return name !== undefined && value !== undefined ? [[name, value]] : [];
    });
    const run = [...only('pre').text.matchAll(/npm (?:run )?(?<script>[\w:]+)/g)].map(
      ({ groups }: RegExpExecArray): string => groups?.script ?? '',
    );
    const required = { DISCORD_API_KEY: 'token', AI_GATEWAY_API_KEY: 'key' };

    expect(settings.length).toBeGreaterThan(0);
    for (const [name, value] of settings) {
      // The bot refuses a value that it does not know, and a name that it does not know changes nothing.
      expect(readEnv({ ...required, [name]: value }), `${name}=${value}`).not.toEqual(readEnv(required));
    }
    expect(run).toEqual(['install', 'setup', 'start']);
    expect(Object.keys(scripts)).toEqual(expect.arrayContaining(['setup', 'start']));
    expect(words.match(/Node\.js \d+/g)).toEqual([`Node.js ${engines.node.replace('>=', '')}`]);
    expect(codes.filter((text: string): boolean => /^[a-z]+\/[a-z]/.test(text))).toEqual([
      DEFAULT_MODEL_ID,
      ...DEFAULT_MODEL_FALLBACKS,
    ]);
  });
});

describe('publishing the page', () => {
  const workflow = read(WORKFLOW);
  const REPOSITORY = 'https://code.example.org/somebody/lucy';
  const ADDRESS = 'https://somebody.example.org/lucy';

  /** Runs the script of the workflow, as GitHub would, on a page in a folder of its own. */
  const publish = (page: string): { status: number | null; folder: string } => {
    const { indent = '', script = '' } =
      /^(?<indent> +)run: \|\n(?<script>(?:\k<indent> {2}.*\n|\n)+)/m.exec(workflow)?.groups ?? {};
    const checkout = mkdtempSync(join(tmpdir(), 'site-'));
    cpSync(join(ROOT, PREVIEW), join(checkout, PREVIEW));
    cpSync(join(ROOT, PAGE), join(checkout, PAGE));
    writeFileSync(join(checkout, PAGE), page);
    const { status } = spawnSync('bash', ['-e', '-c', script.replaceAll(`\n${indent}  `, '\n')], {
      cwd: checkout,
      env: { PATH: process.env.PATH, REPOSITORY, PAGE: ADDRESS },
    });
    return { status, folder: join(checkout, '_site') };
  };

  test('is started by hand only', () => {
    const { triggers } = /^on:\n(?<triggers>(?: +.*\n)+)/m.exec(workflow)?.groups ?? {};

    expect(triggers).toBe('  workflow_dispatch:\n');
  });

  test('leads its links to the files of the repository, and previews to the picture beside it', () => {
    const { status, folder } = publish(html);
    const page = readPage(readFileSync(join(folder, 'index.html'), 'utf8'));
    const { places, away } = linksOf(page);
    const files = `${REPOSITORY}/blob/HEAD/`;

    expect(status).toBe(0);
    expect(readdirSync(folder).toSorted()).toEqual(['index.html', 'social.png']);
    expect(places).toEqual(linksOf(elements).places);
    expect(away).toEqual(linksOf(elements).away.map((link: string): string => link.replace('../', files)));
    expect(previewsOf(page)).toEqual([`${ADDRESS}/social.png`]);
    expect(page.find(({ name }: PageElement): boolean => name === 'pre')?.text).toContain(`git clone ${REPOSITORY} lucy`);
  });

  test('stops at a link that would lead nowhere', () => {
    expect(publish(`${html}<a href='../README.md'>README</a>`).status).toBe(1);
  });

  test('keeps the address of the repository out of the files', () => {
    expect(`${html}${workflow}`).not.toMatch(/github\.(?:com|io)|gitlab|codeberg/);
  });
});
