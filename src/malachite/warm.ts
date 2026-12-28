import type { MlcCli } from './cli';
import type { Malachite } from './client';

/** What is asked beforehand, and who hears of it when that fails. */
export interface WarmOptions {
  /** The MCP connection; absent when none is set up. */
  readonly malachite?: Pick<Malachite, 'warm'>;
  /** The command line; absent when there is none. */
  readonly cli?: Pick<MlcCli, 'warm'>;
  /** Told, in one line for the log, what failed and why. */
  readonly onNote: (line: string) => void;
}

/**
 * Asks Malachite in the background for its tools, and `mlc` for its commands, so that the first question of someone
 * who gets them need not wait for that. When it fails, that question asks again.
 *
 * @param options What is set up, and the log.
 */
export function warmMalachite({ malachite, cli, onNote }: WarmOptions): void {
  malachite?.warm((line: string): void => onNote(`Could not list the tools of Malachite: ${line}`));
  cli?.warm((line: string): void => onNote(`Could not list the commands of Malachite: ${line}`));
}
