import type { ToolResult } from './client';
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
}

/**
 * Runs the real `mlc` program. It never starts the daemon.
 *
 * What may run is not decided here: `MalachiteGate` is the only caller that passes on what someone asked for.
 */
export class MlcCli {
  /** `mlc` as a program of the host. */
  private readonly program: Program;

  /**
   * @param options How to run `mlc`.
   */
  constructor(options: MlcCliOptions) {
    this.program = new Program({
      ...options,
      set: { NO_COLOR: '1', MLC_NO_AUTOSTART: '1' },
      notStarted: 'Could not run `mlc`. Set MALACHITE_MLC_PATH to the program.',
    });
  }

  /**
   * Runs one command.
   *
   * @param args The arguments after `mlc`, one per element.
   * @returns What it printed; `isError` when it failed or was stopped. Rejects when `mlc` cannot be started.
   */
  run(args: readonly string[]): Promise<ToolResult> {
    return this.program.run(args);
  }
}
