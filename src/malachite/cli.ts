import { Refusal } from '../refusal';
import { type Remembered, remembered } from '../remembered';
import { OFFER_MEMORY, type ToolResult } from './client';
import { Program } from './program';

/** How to run the `mlc` command line. */
export interface MlcCliOptions {
  /** The `mlc` program. */
  command: string;
  /** Arguments before the command's own, for running a stand-in. */
  commandArgs?: string[];
  /** The bot's environment. `mlc` gets it without the variables that hold secrets. */
  env: NodeJS.ProcessEnv;
  /** After this long the program is stopped. */
  timeoutMs?: number;
  /** The most bytes kept of what it prints. */
  maxBytes?: number;
  /** The clock the age of the remembered help is told by, in milliseconds; the system's when absent. */
  now?: () => number;
}

/** What a run of `mlc` gave. */
export interface MlcResult extends ToolResult {
  /** Set when `mlc` did not understand the command line, and so did nothing. */
  usageError?: true;
}

/** The exit code `mlc` gives for a command line it does not understand. */
const USAGE_EXIT = 2;
/** Told when `mlc --help` fails, also in the prompt of people who may not see what `mlc` prints. */
const HELP_FAILED = '`mlc --help` failed. Running it in a terminal shows why.';

/**
 * Runs the real `mlc` program. It never starts the daemon.
 *
 * What may run is not decided here: `MalachiteGate` is the only caller that passes on what someone asked for.
 */
export class MlcCli {
  /** `mlc` as a program of the host. */
  private readonly program: Program;
  /** What `mlc --help` last printed. */
  private readonly overview: Remembered<string>;

  /**
   * @param options How to run `mlc`.
   */
  constructor({ now, ...options }: MlcCliOptions) {
    this.program = new Program({
      ...options,
      set: { NO_COLOR: '1', MLC_NO_AUTOSTART: '1' },
      notStarted: 'Could not run `mlc`. Set MALACHITE_MLC_PATH to the program.',
    });
    this.overview = remembered(
      async (): Promise<string> => {
        const { text, isError } = await this.run(['--help']);
        if (isError) throw new Refusal(HELP_FAILED, { cause: text });
        return text;
      },
      { ...OFFER_MEMORY, now },
    );
  }

  /**
   * Says which commands there are. It is remembered for a while ({@link OFFER_MEMORY}).
   *
   * @returns What `mlc --help` prints. Rejects with a {@link Refusal} when that fails, whose `cause` alone
   *   has what was printed.
   */
  help(): Promise<string> {
    return this.overview.get();
  }

  /**
   * Runs `mlc --help` in the background, so that the first question need not wait for it.
   *
   * @param onFailure Told why, in one line that is safe to log, when that fails, or later when the remembered help cannot
   *   be renewed. It must not throw.
   * @returns Nothing.
   */
  warm(onFailure: (line: string) => void): void {
    this.overview.warm(onFailure);
  }

  /**
   * Runs one command.
   *
   * @param args The arguments after `mlc`, one per element.
   * @returns What it printed; `isError` when it failed or was stopped. Rejects when `mlc` cannot be started.
   */
  async run(args: readonly string[]): Promise<MlcResult> {
    const { text, isError, exitCode } = await this.program.output(args);
    return exitCode === USAGE_EXIT ? { text, isError, usageError: true } : { text, isError };
  }
}
