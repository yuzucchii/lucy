import { mkdtempSync, readFileSync, renameSync, symlinkSync, writeFileSync } from 'node:fs';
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
  /** Puts a program in the place of the fake that prints this and ends with this exit code, whatever it is asked. */
  replaced: (by: { prints: string; exitCode: number }) => void;
  /** Puts the fake back. */
  restored: () => void;
}

/** A program that logs its run as the fake does, then prints `prints`. */
const stubSource = (prints: string, exitCode: number): string => `
import { appendFileSync } from 'node:fs';
const [log, ...args] = process.argv.slice(2);
appendFileSync(log, JSON.stringify({ args, env: Object.keys(process.env) }) + '\\n');
console.log(${JSON.stringify(prints)});
process.exitCode = ${exitCode};
`;

/**
 * Starts a log for a fake `mlc` and makes a runner of it.
 *
 * @param options Variables the bot is to have besides PATH, a shorter timeout and the runner's clock.
 * @returns The runner and what reached the fake.
 */
export function fakeCli(
  options: { env?: NodeJS.ProcessEnv; timeoutMs?: number; now?: () => number } = {},
): FakeCli {
  const folder = mkdtempSync(join(tmpdir(), 'fake-cli-'));
  const log = join(folder, 'log.jsonl');
  writeFileSync(log, '');
  // The runner starts whatever is at this path, as it would after an update of the real program.
  const program = join(folder, 'mlc.mts');
  const next = join(folder, 'next.mts');
  const restored = (): void => {
    symlinkSync(FAKE, next);
    renameSync(next, program);
  };
  restored();
  const entries = (): z.infer<typeof runSchema>[] =>
    readFileSync(log, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line: string): z.infer<typeof runSchema> => runSchema.parse(JSON.parse(line)));
  const runs = (): string[][] => entries().map((entry: z.infer<typeof runSchema>): string[] => entry.args);
  return {
    cli: new MlcCli({
      command: process.execPath,
      commandArgs: [program, log],
      env: { PATH: process.env.PATH, ...options.env },
      timeoutMs: options.timeoutMs,
      now: options.now,
    }),
    replaced: ({ prints, exitCode }: { prints: string; exitCode: number }): void => {
      writeFileSync(next, stubSource(prints, exitCode));
      renameSync(next, program);
    },
    restored,
    runs,
    commands: (): string[][] => runs().filter((args: string[]): boolean => args[0] !== 'help' && args.at(-1) !== '--help'),
    environments: (): string[][] => entries().map((entry: z.infer<typeof runSchema>): string[] => entry.env),
  };
}
