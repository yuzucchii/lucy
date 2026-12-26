import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { MlcCli } from '../src/malachite/cli';

const FAKE = resolve(__dirname, 'fake-cli.mts');

/** One run of the fake: what it was given. */
const runSchema = z.object({ args: z.array(z.string()), env: z.array(z.string()) });

/** A command line that runs the fake `mlc`, and what reached that program. */
export interface FakeCli {
  /** The bot's runner, pointed at the fake. */
  cli: MlcCli;
  /** The arguments of every run, in order. */
  runs: () => string[][];
  /** The arguments of every run but those that only ask what commands there are. */
  commands: () => string[][];
  /** The names of the variables each run got. */
  environments: () => string[][];
}

/**
 * Starts a log for a fake `mlc` and makes a runner of it.
 *
 * @param options Variables the bot is to have besides PATH, and a shorter timeout.
 * @returns The runner and what reached the fake.
 */
export function fakeCli(options: { env?: NodeJS.ProcessEnv; timeoutMs?: number } = {}): FakeCli {
  const log = join(mkdtempSync(join(tmpdir(), 'fake-cli-')), 'log.jsonl');
  writeFileSync(log, '');
  const entries = (): z.infer<typeof runSchema>[] =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line: string): z.infer<typeof runSchema> => runSchema.parse(JSON.parse(line)));
  const runs = (): string[][] => entries().map((entry: z.infer<typeof runSchema>): string[] => entry.args);
  return {
    cli: new MlcCli({
      command: process.execPath,
      commandArgs: [FAKE, log],
      env: { PATH: process.env.PATH, ...options.env },
      timeoutMs: options.timeoutMs,
    }),
    runs,
    commands: (): string[][] => runs().filter((args: string[]): boolean => args[0] !== 'help' && args.at(-1) !== '--help'),
    environments: (): string[][] => entries().map((entry: z.infer<typeof runSchema>): string[] => entry.env),
  };
}
