import { execFile, type ExecFileException } from 'node:child_process';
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
  /** Variables the program is given besides. */
  set?: Record<string, string>;
  /** What to say when the program cannot be started. It must name no local path. */
  notStarted: string;
  /** After this long the program is stopped. */
  timeoutMs?: number;
  /** The most bytes kept of what it prints. */
  maxBytes?: number;
}

/** What a run gave, with what it wrote to its standard output kept apart from its messages. */
export interface ProgramOutput extends ToolResult {
  /** The standard output alone, redacted, for reading. */
  stdout: string;
}

const TIMEOUT_MS = 60_000;
const MAX_BYTES = 1_000_000;
/** Variables named like this hold a secret. */
const SECRET_NAME = /(?:^|_)(?:API_?KEY|KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIALS?)(?:_|$)/i;
/** Shorter values are no credential, and blanking them out would garble the output. */
const SHORTEST_SECRET = 8;

/**
 * Runs one program with a list of arguments: there is no shell, so every character reaches it as it is. It gets no
 * input and none of the bot's secrets, and what it prints is redacted and capped.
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
    this.env = {
      ...Object.fromEntries(entries.filter(([name]: [string, string | undefined]): boolean => !SECRET_NAME.test(name))),
      ...options.set,
    };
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
   * @returns As {@link Program.run}, and the standard output by itself.
   */
  output(args: readonly string[]): Promise<ProgramOutput> {
    const { command, commandArgs = [], notStarted, timeoutMs = TIMEOUT_MS, maxBytes = MAX_BYTES } = this.options;
    return new Promise((resolve: (result: ProgramOutput) => void, reject: (error: Error) => void): void => {
      const child = execFile(
        command,
        [...commandArgs, ...args],
        { env: this.env, timeout: timeoutMs, maxBuffer: maxBytes, killSignal: 'SIGKILL', encoding: 'utf8' },
        (error: ExecFileException | null, stdout: string, stderr: string): void => {
          const printed = [stdout, stderr]
            .map((part: string): string => part.trimEnd())
            .filter(Boolean)
            .join('\n');
          let note = '';
          if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
            note = '(The output was too long and is cut. The command was stopped there.)';
          } else if (error?.killed) {
            note = `(Stopped after ${timeoutMs / 1000} s. What it was doing may or may not have happened.)`;
          } else if (typeof error?.code === 'number') {
            note = `(exit code ${error.code})`;
          } else if (error?.signal) {
            note = `(ended by ${error.signal})`;
          } else if (error) {
            // Not started at all. The system's message names local paths, so it stays in the log.
            reject(new MalachiteError(notStarted, { cause: error }));
            return;
          }
          const text = redactSecrets([printed, note].filter(Boolean).join('\n'), this.secrets);
          resolve({ text: text || '(no output)', isError: error !== null, stdout: redactSecrets(stdout, this.secrets) });
        },
      );
      // Nothing can be typed: a program that asks finds the input closed.
      child.stdin?.end();
    });
  }
}
