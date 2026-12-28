import type { MlcCli } from '../malachite/cli';
import { type Malachite, MalachiteError } from '../malachite/client';
import { Refusal } from '../refusal';
import { type OnUnread, type Part, readPart } from './part';

/** What there is of Malachite. */
export interface MalachiteParts {
  /** The MCP connection; absent when none is set up. */
  readonly malachite?: Pick<Malachite, 'check'>;
  /** The command line; absent when there is none. */
  readonly cli?: Pick<MlcCli, 'run'>;
}

/** Whether Malachite answers at this moment: a way that was read has answered. */
export interface MalachiteState {
  /** Its command line; absent when there is none. */
  readonly commandLine?: Part<true>;
  /** Its tools over MCP; absent when no connection is set up. */
  readonly tools?: Part<true>;
}

/** A command that asks the running Malachite and only reports. `mlc --help` would also answer while that is off. */
const ASKS_IT: readonly string[] = ['status'];

/** Whether there is a program `mlc` to ask. Rejects when there is one and it does not do what it is asked. */
async function askCommandLine(cli: Pick<MlcCli, 'run'>, isExpected: boolean): Promise<boolean> {
  let isError: boolean;
  try {
    ({ isError } = await cli.run(ASKS_IT));
  } catch (error) {
    // What the runner rejects with when it cannot start the program.
    if (error instanceof MalachiteError && !isExpected) return false;
    throw error;
  }
  if (isError) throw new Refusal('`mlc status` failed. Running it in a terminal shows why.');
  return true;
}

/**
 * Asks Malachite whether it answers, on each way that is set up. Nothing remembered is used, and nothing is changed.
 *
 * @param parts What there is of it.
 * @param onUnread Told why a way does not answer.
 * @returns What came of it; undefined when Malachite is not set up. That is so as well when there is no connection and
 *   no program `mlc`: the bot looks for one under that name even when the host never spoke of Malachite.
 */
export async function readMalachite(
  { malachite, cli }: MalachiteParts,
  onUnread: OnUnread,
): Promise<MalachiteState | undefined> {
  const askTools = async (connection: Pick<Malachite, 'check'>): Promise<true> => {
    await connection.check();
    return true;
  };
  const [asked, tools] = await Promise.all([
    cli &&
      readPart(
        'the command line of Malachite',
        (): Promise<boolean> => askCommandLine(cli, malachite !== undefined),
        onUnread,
      ),
    malachite && readPart('the tools of Malachite', (): Promise<true> => askTools(malachite), onUnread),
  ]);
  const commandLine: Part<true> | undefined =
    asked?.kind === 'read' ? (asked.value ? { kind: 'read', value: true } : undefined) : asked;
  return commandLine || tools ? { commandLine, tools } : undefined;
}
