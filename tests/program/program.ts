import { type ChildProcess, execFile, spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { promisify, stripVTControlCharacters } from 'node:util';
import { afterAll, beforeAll } from 'vitest';
import { SKILLS_FOLDER, SOUL_EXAMPLE_FILE, SOULS_FOLDER } from '../../src/config';

const PROJECT = resolve(__dirname, '..', '..');

/** What the program and Seyfert read in the folder the program runs in. */
const READ = ['seyfert.config.mjs', 'package.json', SKILLS_FOLDER, SOULS_FOLDER, SOUL_EXAMPLE_FILE];

/** How a run of the program ended. */
export interface Ending {
  /** Its exit code; none when a signal ended it. */
  code: number | null;
  /** The signal that ended it; none when it ended by itself. */
  signal: NodeJS.Signals | null;
}

/** How the program is started. */
export interface ProgramOptions {
  /** Its settings, by their names in `.env.example`. One that is undefined is left out. */
  settings: Readonly<Record<string, string | undefined>>;
  /** The ports of the stand-ins for Discord and for the model gateway. */
  ports: { discord: number; model: number };
  /** Told each connection the program tried to open to anywhere else. */
  refused: (what: string) => void;
}

/** The program, built and started as its owner does. */
export interface RunningProgram {
  /** What it has written since it was started last, without colours. */
  log: () => string;
  /** How it ended; undefined while it runs. */
  ending: () => Ending | undefined;
  /** Sends it a signal, and gives how it ended once it has. */
  stop: (signal: NodeJS.Signals) => Promise<Ending>;
  /** Starts it again, on the same database, once it has ended. */
  restart: () => void;
  /** Ends it, whatever it is doing. */
  kill: () => Promise<void>;
}

/** The folder the program of this test file is built into and runs in. */
let folder: string;
let started = 0;

beforeAll(async (): Promise<void> => {
  // Inside the project: a command that lies elsewhere cannot import Seyfert.
  mkdirSync(join(PROJECT, '.scratch'), { recursive: true });
  folder = mkdtempSync(join(PROJECT, '.scratch', 'program-'));
  // As `npm run build` does it. The Prisma client is there: whoever runs the tests has generated it.
  const compiler = join(PROJECT, 'node_modules', '.bin', 'tsc');
  await promisify(execFile)(
    process.execPath,
    [compiler, '-p', 'tsconfig.json', '--outDir', join(folder, 'dist')],
    { cwd: PROJECT },
  );
  for (const path of READ) symlinkSync(join(PROJECT, path), join(folder, path));
});

afterAll((): void => {
  // The links go, and what they lead to stays.
  if (folder) rmSync(folder, { recursive: true, force: true });
});

/** Gives each line of a stream once it is whole. */
function eachLine(stream: Readable, told: (line: string) => void): void {
  let begun = '';
  stream.setEncoding('utf8').on('data', (text: string): void => {
    const lines = (begun + text).split('\n');
    begun = lines.pop() ?? '';
    lines.forEach(told);
  });
}

/**
 * Starts the program with a database and a personality of its own. Whoever starts it has to end it with `kill`.
 *
 * @param options Its settings and the stand-ins it works with.
 * @returns The program.
 */
export function startProgram({ settings, ports, refused }: ProgramOptions): RunningProgram {
  const own = join(folder, `run-${++started}`);
  const home = join(own, 'home');
  // Nothing is in it, so the bot does not find a Malachite that is installed on this machine.
  const programs = join(own, 'bin');
  for (const path of [home, programs]) mkdirSync(path, { recursive: true });
  const env = {
    PATH: programs,
    HOME: home,
    DATABASE_PATH: join(own, 'chatbot.db'),
    SOUL_PATH: join(own, 'SOUL.md'),
    ...settings,
  };
  const preload = pathToFileURL(join(__dirname, 'preload.mts'));
  preload.search = new URLSearchParams({ discord: String(ports.discord), model: String(ports.model) }).toString();

  let log = '';
  let ending: Ending | undefined;
  let ended: Promise<Ending>;
  let child: ChildProcess;

  const start = (): void => {
    log = '';
    ending = undefined;
    const { promise, resolve: end, reject } = Promise.withResolvers<Ending>();
    ended = promise;
    child = spawn(process.execPath, ['--import', preload.href, 'dist/main.js'], {
      cwd: folder,
      env,
      // The fourth is where the preload says what it refused, and how it learns that the test is gone.
      stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
    });
    const [, output, errors, refusals] = child.stdio;
    for (const stream of [output, errors]) {
      if (stream instanceof Readable) {
        stream.setEncoding('utf8').on('data', (text: string): void => void (log += stripVTControlCharacters(text)));
      }
    }
    if (refusals instanceof Readable) eachLine(refusals, refused);
    child.once('error', reject);
    // Not `exit`: only now all it wrote is here.
    child.once('close', (code: number | null, signal: NodeJS.Signals | null): void => {
      ending = { code, signal };
      end(ending);
    });
  };
  start();

  const stop = (signal: NodeJS.Signals): Promise<Ending> => {
    child.kill(signal);
    return ended;
  };
  return {
    log: (): string => log,
    ending: (): Ending | undefined => ending,
    stop,
    restart: (): void => {
      if (!ending) throw new Error('The program still runs, so it cannot be started again.');
      start();
    },
    kill: async (): Promise<void> => {
      await stop('SIGKILL');
    },
  };
}
