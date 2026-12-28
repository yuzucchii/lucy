import { readFileSync } from 'node:fs';
import { matchesGlob, posix, resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import * as config from '../src/config';

/** The folder of the bot's data in the image, which is a volume. */
const VOLUME = '/app/data';

/** Constants of src/config.ts whose names look like a path in the project but are not: the folder next to the database. */
const NOT_IN_PROJECT: ReadonlySet<string> = new Set(['PROFILE_FOLDER']);

/** What the bot and Seyfert read by fixed names, which src/config.ts does not list. */
const FIXED = ['dist', 'souls', 'seyfert.config.mjs', 'package.json'];

/** The documentation this package brings, and the other files that name npm scripts. */
const NAMING_SCRIPTS = [
  'README.md',
  'docs/setup.md',
  'docs/malachite.md',
  'docs/privacy.md',
  'docs/look.md',
  'docs/development.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'CHANGELOG.md',
  'Dockerfile',
  'compose.yaml',
  'deploy/lucy.service',
  '.github/workflows/ci.yml',
];

const packageSchema = z.object({ scripts: z.record(z.string(), z.string()) });

function read(file: string): string {
  return readFileSync(resolve(__dirname, '..', file), 'utf8');
}

/** The lines of a file that say something, without comments. */
function linesOf(file: string): string[] {
  return read(file)
    .split('\n')
    .map((line: string): string => line.trim())
    .filter((line: string): boolean => line !== '' && !line.startsWith('#'));
}

/** The instructions of each stage of the Dockerfile, one per line. The last stage becomes the image. */
function stages(): string[][] {
  const instructions = linesOf('Dockerfile').join('\n').replaceAll('\\\n', ' ');
  return instructions.split(/\n(?=FROM )/).map((stage: string): string[] => stage.split('\n'));
}

/** The instructions of the stage that becomes the image. */
function imageStage(): string[] {
  return stages().at(-1) ?? [];
}

/** What a stage runs and copies, in order, with each command of a RUN by itself. */
function stepsOf(stage: readonly string[]): string[] {
  return stage.flatMap((line: string): string[] =>
    line.startsWith('RUN ') ? line.slice('RUN '.length).split(/\s*&&\s*/) : [line],
  );
}

/** The lines of compose.yaml that set a variable, which wins over the one in .env. */
function composeValues(name: string): string[] {
  return linesOf('compose.yaml').filter((line: string): boolean => line.startsWith(`${name}:`));
}

/** Where the image has what its COPY instructions take from the project: project path to path in /app. */
function copied(): Map<string, string> {
  const pairs = imageStage()
    .filter((line: string): boolean => line.startsWith('COPY '))
    .flatMap((line: string): [string, string][] => {
      const paths = line.split(/\s+/).slice(1).filter((word: string): boolean => !word.startsWith('--'));
      const target = paths.at(-1) ?? '';
      return paths.slice(0, -1).map((source: string): [string, string] => {
        const from = posix.relative('/app', posix.resolve('/app', source));
        // Into a folder a file keeps its name, while a folder gives only what is in it.
        const isFile = posix.extname(from) !== '';
        return [from, posix.normalize(isFile && target.endsWith('/') ? posix.join(target, from) : target)];
      });
    });
  return new Map(pairs);
}

/** The paths of src/config.ts that are read relative to the project root. */
function configured(): string[] {
  return Object.entries(config).flatMap(([name, value]: [string, unknown]): string[] =>
    /_(?:FILE|FOLDER)$/.test(name) && !NOT_IN_PROJECT.has(name) ? [z.string().parse(value)] : [],
  );
}

/** The variables that move a default path of src/config.ts, such as DATABASE_PATH. */
function pathVariables(): string[] {
  return Object.keys(config).flatMap((name: string): string[] => /^DEFAULT_(\w+_PATH)$/.exec(name)?.slice(1) ?? []);
}

/** Whether Docker leaves a path out: the last pattern that matches it or a folder above it decides. */
function isIgnored(path: string): boolean {
  const parts = path.split('/');
  const itAndAbove = parts.map((_: string, index: number): string => parts.slice(0, index + 1).join('/'));
  const last = linesOf('.dockerignore')
    .filter((line: string): boolean =>
      itAndAbove.some((candidate: string): boolean => matchesGlob(candidate, line.replace(/^!/, ''))),
    )
    .at(-1);
  return last !== undefined && !last.startsWith('!');
}

describe('the container image', () => {
  test('has every file and folder the bot reads in the project, at the same place', () => {
    const inImage = copied();
    expect(configured()).toEqual(expect.arrayContaining([config.SKILLS_FOLDER, config.SOUL_EXAMPLE_FILE]));
    for (const path of [...configured(), ...FIXED]) expect([path, inImage.get(path)]).toEqual([path, path]);
  });

  test('keeps every file the bot writes or its host adds in the volume, in compose.yaml too', () => {
    const stage = imageStage();
    expect(stage).toContain(`VOLUME ${VOLUME}`);
    expect(read('compose.yaml')).toContain(`- data:${VOLUME}\n`);
    expect(pathVariables()).toEqual(expect.arrayContaining(['DATABASE_PATH', 'SOUL_PATH']));
    const env = stage.filter((line: string): boolean => line.startsWith('ENV ')).join(' ');
    for (const name of pathVariables()) {
      expect(env).toContain(` ${name}=${VOLUME}/`);
      // An empty line in .env would win over the image, so compose.yaml names the path again.
      expect(read('compose.yaml')).toContain(` ${name}: ${VOLUME}/`);
    }
  });

  test('runs the built bot as a user that is not root', () => {
    const stage = imageStage();
    // The last USER counts, so there is only this one.
    expect(stage.filter((line: string): boolean => line.startsWith('USER'))).toEqual(['USER node']);
    expect(stage).toContain('STOPSIGNAL SIGTERM');
    expect(stage.at(-1)).toBe('CMD ["node", "dist/main.js"]');
  });

  test('gives the data folder to that user while it is still root, and before the folder becomes a volume', () => {
    const steps = stepsOf(imageStage());
    const given = steps.filter((step: string): boolean =>
      ['mkdir data', 'chown node:node data', 'USER node', `VOLUME ${VOLUME}`].includes(step),
    );
    expect(given).toEqual(['mkdir data', 'chown node:node data', 'USER node', `VOLUME ${VOLUME}`]);
  });

  test('has the program built in the first stage, with everything the build needs installed', () => {
    const build = stages()[0] ?? [];
    expect(build[0]).toMatch(/^FROM \S+ AS build$/);
    const steps = stepsOf(build).map((step: string): string => step.replace(/ --no-\S+/g, ''));
    const inOrder = ['npm ci', 'COPY . .', 'npm run build'];
    expect(steps.filter((step: string): boolean => inOrder.includes(step))).toEqual(inOrder);

    const dist = imageStage().filter((line: string): boolean => /^(?:COPY|ADD) .*\bdist\b/.test(line));
    expect(dist).toEqual(['COPY --from=build /app/dist ./dist']);
  });

  test('installs its packages itself, without those only the development needs', () => {
    const installs = stepsOf(imageStage()).filter((step: string): boolean => /^npm (?:ci|i|install)\b/.test(step));
    expect(installs).toHaveLength(1);
    expect(installs[0]).toMatch(/^npm ci .*--omit=dev\b/);
  });

  test('gets the settings of .env from compose.yaml, but never the Malachite agent of this machine', () => {
    expect(linesOf('compose.yaml')).toContain('env_file: .env');
    expect(composeValues('REPLY_MODE')).toEqual(['REPLY_MODE: gateway']);
    expect(composeValues('MALACHITE_AGENT_ID')).toEqual(["MALACHITE_AGENT_ID: ''"]);
  });

  test.each([
    '.env',
    '.env.local',
    'deploy/.env',
    'bash_profile',
    'SOUL.md',
    'SOUL.md.draft',
    'data/chatbot.db',
    'data/profiles/1.md',
    'profiles/1.md',
    'other.db',
    'other.db-wal',
    '.scratch/notes.txt',
    'node_modules/zod/package.json',
    'dist/main.js',
  ])('is built without %s', (path: string) => {
    expect(isIgnored(path)).toBe(true);
  });

  test('is built with everything the build needs', () => {
    // dist is made during the build, and must not come from the host.
    const needed = [...configured(), ...FIXED.filter((path: string): boolean => path !== 'dist')];
    const sources = ['package-lock.json', 'tsconfig.json', 'prisma.config.ts', 'prisma/schema.prisma', 'src/main.ts'];
    for (const path of [...needed, ...sources, 'src/profiles/detail.ts', 'skills/owner-basics.md']) {
      expect([path, isIgnored(path)]).toEqual([path, false]);
    }
  });
});

describe('the npm scripts', () => {
  test.each(NAMING_SCRIPTS)('named in %s exist', (file: string) => {
    const { scripts } = packageSchema.parse(JSON.parse(read('package.json')));
    const named = [...read(file).matchAll(/\bnpm (?:run ([\w:-]+)|(test|start)\b)/g)];
    for (const [, run, short] of named) expect(Object.keys(scripts)).toContain(run ?? short);
  });
});
