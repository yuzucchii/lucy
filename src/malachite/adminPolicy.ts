import { z } from 'zod';
import { classifyCommand, type Verdict } from './cliPolicy';
import { CLI_TOOL, readCliArguments } from './cliTool';
import type { ProposedCall } from './toolLoop';

/**
 * What an admin may do in Malachite: read its status, and start or message agents after their own confirmation.
 * Everything else is the owner's, so this lists what is allowed and refuses the rest, known or not.
 */

/** The commands of `mlc` that only report how things stand. */
export const STATUS_COMMANDS: readonly (readonly string[])[] = [
  ['status'],
  ['version'],
  ['agent', 'ls'],
  ['agent', 'status'],
  ['cat', 'ls'],
  ['ch', 'ls'],
  ['workflow', 'ls'],
  ['workflow', 'show'],
];

/** The MCP tools that only report how things stand. `read_channel` is not one: it shows what was said. */
const STATUS_TOOLS: ReadonlySet<string> = new Set(['list_channels', 'list_children', 'workflow_status']);

/**
 * The MCP tools that give an agent work, with the arguments an admin may set. Strict: an argument that is not named
 * here, such as a model, refuses the call.
 */
const WORK_TOOLS: Readonly<Record<string, z.ZodType>> = {
  spawn_agent: z.strictObject({ task: z.string(), name: z.string().optional() }),
  post_message: z.strictObject({ text: z.string(), channel: z.string().optional(), thread: z.string().optional() }),
};

const REFUSED = 'Only the owner of this bot may run that. An admin can read the status, and start or message agents.';
const REFUSED_WITHOUT_WORK = 'Only the owner of this bot may run that. An admin can read the status.';

/**
 * Says whether a command of `mlc` only reports how things stand.
 *
 * @param args The arguments after `mlc`, one per element.
 * @returns Whether it does, or only prints a help text.
 */
export function isStatusCommand(args: readonly string[]): boolean {
  if (classifyCommand(args).kind !== 'read') return false;
  if (args.at(-1) === '--help') return true;
  return STATUS_COMMANDS.some((command: readonly string[]): boolean =>
    command.every((word: string, i: number): boolean => args[i] === word),
  );
}

/**
 * Says whether an admin is given an MCP tool at all.
 *
 * @param tool The tool's name.
 * @param givesWork Whether admins of this bot may start and message agents.
 * @returns Whether they are.
 */
export function adminMayUse(tool: string, givesWork = true): boolean {
  return STATUS_TOOLS.has(tool) || (givesWork && Object.hasOwn(WORK_TOOLS, tool));
}

/**
 * Says what happens to a call made for an admin.
 *
 * @param call The tool and its arguments.
 * @param givesWork Whether admins of this bot may start and message agents.
 * @returns Whether it runs, needs the admin's confirmation or is refused.
 */
export function adminVerdict({ tool, args }: ProposedCall, givesWork = true): Verdict {
  const refused: Verdict = { kind: 'refused', reason: givesWork ? REFUSED : REFUSED_WITHOUT_WORK };
  if (tool === CLI_TOOL) {
    const words = readCliArguments(args);
    return words && isStatusCommand(words) ? { kind: 'read' } : refused;
  }
  if (STATUS_TOOLS.has(tool)) return { kind: 'read' };
  if (givesWork && Object.hasOwn(WORK_TOOLS, tool) && WORK_TOOLS[tool]?.safeParse(args).success) {
    return { kind: 'confirm' };
  }
  return refused;
}
