import { type Dirent, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { expect, test } from 'vitest';

const SRC = resolve(__dirname, '..', 'src');

/** What Prisma writes by itself, by its own rules. */
const GENERATED = 'generated';

/** The most lines a file may have: beyond that nobody reads it as a whole. */
const MOST_LINES = 450;

/**
 * The files that were longer when this rule was made, with their length of then. They may not grow, and one that got
 * short enough is taken off this list. Nothing is added to it: a file that gets too long is split.
 */
const LONGER: Readonly<Record<string, number>> = { 'malachite/gate.ts': 573 };

const entries: Dirent[] = readdirSync(SRC, { recursive: true, withFileTypes: true });

/** The paths, in src, of what is there, but for what is generated. */
function pathsOf(wanted: (entry: Dirent) => boolean): string[] {
  return entries
    .filter(wanted)
    .map(({ parentPath, name }: Dirent): string => relative(SRC, join(parentPath, name)).replaceAll('\\', '/'))
    .filter((path: string): boolean => path.split('/')[0] !== GENERATED);
}

const files = pathsOf((entry: Dirent): boolean => entry.isFile() && entry.name.endsWith('.ts'));

/** How many lines a file has. */
function linesOf(file: string): number {
  return readFileSync(join(SRC, file), 'utf8').trimEnd().split('\n').length;
}

test('every folder of src has an index.ts', () => {
  const folders = pathsOf((entry: Dirent): boolean => entry.isDirectory());

  expect(folders.length).toBeGreaterThan(0);
  expect(['', ...folders].filter((folder: string): boolean => !files.includes(join(folder, 'index.ts')))).toEqual([]);
});

test('every index.ts names all that is beside it', () => {
  const missing = files
    .filter((file: string): boolean => !file.endsWith('index.ts') && file !== 'main.ts')
    .concat(pathsOf((entry: Dirent): boolean => entry.isDirectory()))
    .filter((path: string): boolean => {
      const index = readFileSync(join(SRC, dirname(path), 'index.ts'), 'utf8');
      return !index.includes(`from './${basename(path, '.ts')}'`);
    });

  expect(missing).toEqual([]);
});

test('no file of src is longer than one can read, and those that were do not grow', () => {
  const tooLong = files
    .map((file: string): [string, number] => [file, linesOf(file)])
    .filter(([file, lines]: [string, number]): boolean => lines > (LONGER[file] ?? MOST_LINES));

  expect(files.length).toBeGreaterThan(0);
  expect(tooLong).toEqual([]);
});

test('the list of longer files names only files that are still longer', () => {
  const short = Object.keys(LONGER).filter((file: string): boolean => linesOf(file) <= MOST_LINES);

  expect(short).toEqual([]);
});
