import type { Writable } from 'node:stream';
import { type CheckedPoint, checkSetup } from './check';
import { SetupStopped, Terminal, type TerminalInput } from './terminal';
import type { WebRequest } from '../webAnswer';
import { runWizard } from './wizard';

/** Goes through the points of an existing setup instead of asking. */
const CHECK = '--check';

/** What a shell takes for "ended by Ctrl+C". */
const STOPPED = 130;

/** What the setup is given by the script that runs it. */
export interface SetupOptions {
  /** What was typed behind the command. */
  args: readonly string[];
  /** The project folder. */
  folder: string;
  /** The environment. */
  env: NodeJS.ProcessEnv;
  /** Where the answers are typed. */
  input: TerminalInput;
  /** Where everything is written. */
  output: Writable;
  /** How Discord and the gateway are asked. */
  request: WebRequest;
}

/** Writes one line for each point and what they come to. */
async function runCheck({ folder, env, request, output }: SetupOptions): Promise<number> {
  const points = await checkSetup({ folder, env, request });
  for (const { ok, text } of points) output.write(`${ok ? 'ok ' : 'fix'}  ${text}\n`);
  const open = points.filter(({ ok }: CheckedPoint): boolean => !ok).length;
  const sum = open ? `${open} of ${points.length} points need you.` : 'All is well. Start the bot with `npm start`.';
  output.write(`\n${sum}\n`);
  return open ? 1 : 0;
}

/**
 * Runs the setup, or with `--check` looks an existing one over.
 *
 * @param options What it is given.
 * @returns The exit code: 0 when all went well. Rejects when a file cannot be read or written.
 */
export async function runSetup(options: SetupOptions): Promise<number> {
  const { args, folder, env, input, output, request } = options;
  const unknown = args.some((arg: string): boolean => arg !== CHECK);
  if (unknown) {
    output.write('Run `npm run setup` to set the bot up, or `npm run setup -- --check` to see what is wrong with it.\n');
    return 1;
  }
  if (args.includes(CHECK)) return runCheck(options);
  if (!input.isTTY) {
    output.write(
      'This setup asks questions, and there is no terminal to answer them in. Copy .env.example to .env instead, run `chmod 600 .env` and fill it in: it says what each setting is for.\n',
    );
    return 1;
  }
  const terminal = new Terminal(input, output);
  terminal.open();
  try {
    await runWizard({ folder, env, request, terminal });
    return 0;
  } catch (error) {
    if (!(error instanceof SetupStopped)) throw error;
    terminal.say(error.message);
    return STOPPED;
  } finally {
    terminal.close();
  }
}
