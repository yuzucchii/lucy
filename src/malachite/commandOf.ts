import { CLI_TOOL, readCliArguments } from './cliTool';
import { formatCommand, visible } from './commandLine';
import { readShellArguments, SHELL_TOOL } from './shell';
import type { ProposedCall } from './toolLoop';

/**
 * Writes the command line a call of the model runs as people read it.
 *
 * @param call The tool and its arguments.
 * @returns The command line; undefined for a tool that runs none, or with arguments that cannot be read.
 */
export function commandOf({ tool, args }: ProposedCall): string | undefined {
  const words = tool === CLI_TOOL ? readCliArguments(args) : undefined;
  if (words) return formatCommand(words);
  const line = tool === SHELL_TOOL ? readShellArguments(args) : undefined;
  return line === undefined ? undefined : visible(line);
}
