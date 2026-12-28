import { z } from 'zod';
import type { DiscoveredTool, ToolArguments } from './client';

/** The name under which the model is given the command line. No MCP tool of Malachite has it. */
export const CLI_TOOL = 'mlc';

/** What the model passes to {@link CLI_TOOL}. A program cannot be given a NUL character. */
export const cliArgumentsSchema = z.strictObject({
  args: z
    .array(
      z
        .string()
        .max(20_000)
        .refine((arg: string): boolean => !arg.includes('\0'), 'An argument holds a NUL character.'),
    )
    .min(1)
    .max(100),
});

/**
 * Reads the arguments of a call of {@link CLI_TOOL}.
 *
 * @param args What the model passed.
 * @returns The arguments for `mlc`, or nothing when they are not a list of texts.
 */
export function readCliArguments(args: ToolArguments): string[] | undefined {
  return cliArgumentsSchema.safeParse(args).data?.args;
}

/** What the model is told about the commands of each kind of user it may be given to. */
const RULES: Record<'owner' | 'admin', readonly string[]> = {
  owner: [
    "Malachite's command line on the owner's computer: it does what the owner can do with `mlc` in their terminal.",
    'Commands that only read run at once; every other one waits until the owner presses a confirm button.',
    'Commands that take or print credentials, ask questions or keep running are refused: the owner runs those in a terminal.',
  ],
  admin: [
    "Malachite's command line, for someone who may see how things stand: only commands that report that are run.",
    'Those are status, version, agent ls, agent status, cat ls, ch ls, workflow ls, workflow show and any --help. Every other command is refused.',
  ],
};

/**
 * Describes the command line to the model. What commands there are comes from the program itself.
 *
 * @param help What `mlc --help` prints.
 * @param level Who it is given for.
 * @returns The tool.
 */
export function cliTool(help: string, level: keyof typeof RULES = 'owner'): DiscoveredTool {
  return {
    name: CLI_TOOL,
    description: [
      ...RULES[level],
      'There is no shell, so no pipes, redirects, globs or variables. For a command you have no example of, read its arguments with ["<command>", "--help"] (and ["<command>", "<subcommand>", "--help"]) first; never guess them.',
      `\`mlc --help\` says:\n${help}`,
    ].join('\n'),
    inputSchema: {
      type: 'object',
      properties: {
        args: {
          type: 'array',
          items: { type: 'string' },
          description: 'The arguments after `mlc`, one per element, for example ["agent", "status", "my-project"].',
        },
      },
      required: ['args'],
      additionalProperties: false,
    },
  };
}
