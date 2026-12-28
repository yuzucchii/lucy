import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { MalachiteError, type ToolResult } from './client';
import { redactSecrets } from './redact';

/** How to run a program of the host. */
export interface ProgramOptions {
  /** The program. */
  command: string;
  /** Arguments before those of a run, for running a stand-in. */
  commandArgs?: string[];
  /** The bot's environment. The program gets it without the variables that hold secrets. */
  env: NodeJS.ProcessEnv;
  /** Of the environment, the only variables the program is given; every one without a secret when absent. */
  keep?: ReadonlySet<string>;
  /** Variables the program is given besides. */
  set?: Record<string, string>;
  /** The folder it runs in; the bot's own when absent. */
  cwd?: string;
  /** Whether it runs in a process group of its own, so that all it started is stopped with it and after it. */
  ownGroup?: boolean;
  /** What to say when the program cannot be started. It must name no local path. */
  notStarted: string;
  /** After this long the program is stopped. */
  timeoutMs?: number;
  /** The most bytes kept of each stream it prints to. */
  maxBytes?: number;
  /**
   * Whether {@link ProgramOutput.stdout} is left as printed. Only for output in a format that is parsed and never
   * shown as it is: blanking out a part of it would break the format.
   */
  verbatimStdout?: boolean;
}

/** What a run gave, with what it wrote to its standard output kept apart from its messages. */
export interface ProgramOutput extends ToolResult {
  /** The standard output alone, for reading; redacted unless {@link ProgramOptions.verbatimStdout} is set. */
  stdout: string;
  /** What it exited with; `null` when it was ended by a signal. */
  exitCode: number | null;
}

const TIMEOUT_MS = 60_000;
const MAX_BYTES = 1_000_000;
/** Variables named like this hold a secret. */
const SECRET_NAME = /(?:^|_)(?:API_?KEY|KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)(?:_|$)/i;
/** Shorter values are no credential, and blanking them out would garble the output. */
const SHORTEST_SECRET = 8;
/**
 * What the system answers when a group has no process left that could be stopped. macOS says EPERM for as long as the
 * last ones have ended but are not cleared away yet.
 */
const NOBODY_LEFT: ReadonlySet<unknown> = new Set(['ESRCH', 'EPERM']);

/** Gathers what a stream gives, up to `maxBytes`; `overflow` is called once more than that has come. */
function gather(stream: Readable, maxBytes: number, overflow: () => void): () => string {
  const chunks: Buffer[] = [];
  let room = maxBytes;
  stream.on('data', (chunk: Buffer): void => {
    chunks.push(chunk.subarray(0, room));
    if (chunk.length > room) overflow();
    room = Math.max(room - chunk.length, 0);
  });
  return (): string => Buffer.concat(chunks).toString('utf8');
}

/** Hands each line a stream gives to `onLine` as it comes, and keeps none of it. */
function follow(stream: Readable, onLine: (line: string) => void): () => string {
  createInterface({ input: stream, crlfDelay: Infinity }).on('line', onLine);
  return (): string => '';
}

/**
 * Runs one program with a list of arguments: nothing is put between them and the program, so every character reaches
 * it as it is. It gets no input but what the caller gives, none of the bot's secrets, and what it prints is redacted
 * and capped.
 */
export class Program {
  /** What the program is started with. */
  private readonly env: NodeJS.ProcessEnv;
  /** What is blanked out of everything it prints. */
  private readonly secrets: string[];

  /**
   * @param options How to run the program.
   */
  constructor(
    /** How to run the program. */
    private readonly options: ProgramOptions,
  ) {
    const entries = Object.entries(options.env);
    const secret = entries.filter(([name]: [string, string | undefined]): boolean => SECRET_NAME.test(name));
    this.secrets = secret.flatMap(([, value]: [string, string | undefined]): string | string[] =>
      value && value.length >= SHORTEST_SECRET ? value : [],
    );
    const { keep } = options;
    const given = ([name]: [string, string | undefined]): boolean =>
      !SECRET_NAME.test(name) && (keep === undefined || keep.has(name));
    this.env = { ...Object.fromEntries(entries.filter(given)), ...options.set };
  }

  /**
   * Runs the program once.
   *
   * @param args Its arguments, one per element.
   * @returns What it printed; `isError` when it failed or was stopped. Rejects when it cannot be started.
   */
  async run(args: readonly string[]): Promise<ToolResult> {
    const { text, isError } = await this.output(args);
    return { text, isError };
  }

  /**
   * Runs the program once, for a caller that reads what it prints.
   *
   * @param args Its arguments, one per element.
   * @param input What it reads from its standard input; nothing can be read when absent.
   * @param onLine Called with each line of its standard output as it comes, unredacted. That output is then neither
   *   kept nor capped, for a program that runs long and prints much. It must not throw.
   * @param signal Stops the program when it fires, which counts as a failure. Once it has fired, nothing is started.
   * @returns As {@link Program.run}, and the standard output by itself.
   */
  output(
    args: readonly string[],
    input?: string,
    onLine?: (line: string) => void,
    signal?: AbortSignal,
  ): Promise<ProgramOutput> {
    const { command, commandArgs = [], cwd, ownGroup = false, notStarted } = this.options;
    const { timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES, verbatimStdout = false } = this.options;
    if (signal?.aborted) {
      return Promise.resolve({ text: '(Stopped before it was run.)', isError: true, stdout: '', exitCode: null });
    }
    return new Promise((resolve: (result: ProgramOutput) => void, reject: (error: Error) => void): void => {
      const argv = [...commandArgs, ...args];
      const settings = { env: this.env, cwd, detached: ownGroup };
      // Without input it is not given a pipe: nothing can be typed, and a program that asks finds the input closed.
      const child =
        input === undefined
          ? spawn(command, argv, { ...settings, stdio: ['ignore', 'pipe', 'pipe'] })
          : spawn(command, argv, { ...settings, stdio: ['pipe', 'pipe', 'pipe'] });
      child.stdin?.on('error', (error: Error): void => {
        // It ended without reading all of it: how it ended is what gets reported.
        if (!('code' in error && error.code === 'EPIPE')) reject(error);
      });
      child.stdin?.end(input);
      /** Why it was stopped, if it was. */
      let stopped: string | undefined;

      /** Kills what is left of the program: with a group of its own, everything it started. */
      const kill = (): void => {
        if (!ownGroup || child.pid === undefined) {
          child.kill('SIGKILL');
          return;
        }
        try {
          process.kill(-child.pid, 'SIGKILL');
        } catch (error) {
          if (!(error instanceof Error && 'code' in error && NOBODY_LEFT.has(error.code))) throw error;
        }
      };
      const stop = (why: string): void => {
        stopped ??= why;
        kill();
        // Whoever still holds a pipe open is not waited for.
        child.stdout.destroy();
        child.stderr.destroy();
      };
      const tooLong = (): void => stop('(The output was too long and is cut. The command was stopped there.)');
      const stdout = onLine ? follow(child.stdout, onLine) : gather(child.stdout, maxBytes, tooLong);
      const stderr = gather(child.stderr, maxBytes, tooLong);
      const timer = setTimeout(
        (): void => stop(`(Stopped after ${timeoutMs / 1000} s. What it was doing may or may not have happened.)`),
        timeoutMs,
      );
      const unwanted = (): void => stop('(Stopped. What it was doing may or may not have happened.)');
      signal?.addEventListener('abort', unwanted, { once: true });
      // What it left running would hold the pipes, and go on unseen.
      if (ownGroup) child.once('exit', kill);

      child.once('error', (error: Error): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', unwanted);
        // Not started at all. The system's message names local paths, so it stays in the log.
        reject(new MalachiteError(notStarted, { cause: error }));
      });
      child.once('close', (code: number | null, endedBy: NodeJS.Signals | null): void => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', unwanted);
        const printed = [stdout(), stderr()]
          .map((part: string): string => part.trimEnd())
          .filter(Boolean)
          .join('\n');
        const ended = endedBy ? `(ended by ${endedBy})` : code ? `(exit code ${code})` : '';
        const note = stopped ?? ended;
        const text = redactSecrets([printed, note].filter(Boolean).join('\n'), this.secrets);
        resolve({
          text: text || '(no output)',
          isError: note !== '',
          stdout: verbatimStdout ? stdout() : redactSecrets(stdout(), this.secrets),
          exitCode: code,
        });
      });
    });
  }
}
