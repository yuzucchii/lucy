import { CLI_TOOL, readCliArguments } from '../malachite/cliTool';
import { formatCommand, visible } from '../malachite/commandLine';
import { readShellArguments, SHELL_TOOL } from '../malachite/shell';
import type { LoopTurn, ProposedCall, RanCall } from '../malachite/toolLoop';
import { whatHappened } from './failureMessage';

/** The most of one command that is repeated back. */
const SHOWN_CALL = 200;

/** A command of `mlc` or of the shell as its command line, on one line; any other call by the tool's name. */
function named({ tool, args }: ProposedCall): string {
  const words = tool === CLI_TOOL ? readCliArguments(args) : undefined;
  if (words) return formatCommand(words);
  const command = tool === SHELL_TOOL ? readShellArguments(args) : undefined;
  return command === undefined ? tool : visible(command).replaceAll('\n', '\\n');
}

/** A line on one call. */
function line({ call, failed }: RanCall): string {
  const written = named(call);
  const shown = written.length > SHOWN_CALL ? `${written.slice(0, SHOWN_CALL)}…` : written;
  // Two backticks around it, so that one inside the command does not end the code.
  return `- \`\` ${shown} \`\` ${failed ? 'failed' : 'ran'}`;
}

/**
 * The small print under an answer that was stopped while it was written.
 *
 * @param ran The calls that had run by then: what they did stays done.
 * @returns The line.
 */
export function stoppedNote(ran: readonly RanCall[]): string {
  const tools = [...new Set(ran.map(({ call }: RanCall): string => `\`${call.tool}\``))];
  return tools.length ? `-# Stopped. Used by then: ${tools.join(', ')}.` : '-# Stopped.';
}

/**
 * What to tell the user when the model failed after calls had run: that the answer is missing, not the actions.
 *
 * @param unfinished Why the model failed and what had run.
 * @returns The message.
 */
export function unfinishedNote({ error, ran }: NonNullable<LoopTurn['unfinished']>): string {
  return [
    `${whatHappened(error)} So the rest of my answer is missing. I had already used these, and did not use them again:`,
    ...ran.map(line),
    'Look at what they did before you ask for the same again.',
  ].join('\n');
}
