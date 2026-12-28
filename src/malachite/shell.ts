import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, resolve, sep } from 'node:path';
import { z } from 'zod';
import { hasProgram } from '../hasProgram';
import type { DiscoveredTool, ToolArguments, ToolResult } from './client';
import { Program } from './program';

/**
 * The bot's own shell. Malachite's `bash` tool cannot serve: it runs in a sandbox that shuts it off from the daemon,
 * so no `mlc` command works there.
 */

/** The name under which the model is given the shell. Malachite's tool of that name is withheld. */
export const SHELL_TOOL = 'bash';

/** The program that reads the command lines. */
const BASH = '/bin/bash';

/** What the model passes to {@link SHELL_TOOL}. A program cannot be given a NUL character. */
const shellArgumentsSchema = z.strictObject({
  command: z
    .string()
    .max(20_000)
    .refine((command: string): boolean => command.trim() !== '' && !command.includes('\0')),
});

/**
 * Reads the arguments of a call of {@link SHELL_TOOL}.
 *
 * @param args What was passed.
 * @returns The command line, or nothing when the arguments do not fit.
 */
export function readShellArguments(args: ToolArguments): string | undefined {
  return shellArgumentsSchema.safeParse(args).data?.command;
}

/** The ways to Malachite that a bot has besides its shell. */
export interface ShellNeighbours {
  /** Whether it has the command line: `mlc` is then a program the shell finds and a tool of its own. */
  readonly cli: boolean;
  /** Whether it has the tools of Malachite. */
  readonly malachite: boolean;
}

/**
 * Describes the shell as the model is offered it.
 *
 * @param neighbours What else reaches Malachite: only what is there is named, so that the model does not try the rest.
 * @returns The tool.
 */
export function shellDefinition({ cli, malachite }: ShellNeighbours): DiscoveredTool {
  const programs = [...(cli ? ['`mlc`'] : []), '`node`', '`npm`'].join(', ');
  const lookups = [...(malachite ? ['`list_channels`'] : []), ...(cli ? ['the `mlc` tool'] : [])].join(' or ');
  return {
    name: SHELL_TOOL,
    description: [
      "Runs a command line with bash on the computer the bot runs on, as the owner's user and without a sandbox.",
      `Every command waits until the owner presses a confirm button that shows it. ${programs} and \`git\` are on the PATH.`,
      'It starts in the home folder, gets no input, is stopped after 60 seconds, and nothing it starts keeps running.',
      ...(lookups ? [`For how agents and channels stand, use ${lookups}: that needs no button.`] : []),
    ].join(' '),
    inputSchema: {
      type: 'object',
      properties: { command: { type: 'string', description: 'The command line, as bash reads it.' } },
      required: ['command'],
      additionalProperties: false,
    },
  };
}

/** All that the shell takes over from the bot's environment: where things are and how text is written. */
const KEPT: ReadonlySet<string> = new Set([
  'HOME',
  'USER',
  'LOGNAME',
  'TMPDIR',
  'LANG',
  'LC_ALL',
  'LC_CTYPE',
  'MLC_HOME',
  'MLC_SOCKET',
]);

/** How the shell is set up. */
export interface ShellOptions {
  /** The bot's environment. Only a few harmless variables of it reach the shell. */
  env: NodeJS.ProcessEnv;
  /** The `mlc` program, when the bot has one. Given as a path, its folder comes first on the PATH. */
  mlcPath?: string;
  /** The host's own settings, read before each command when the file is there. */
  profilePath: string;
  /** After this long a command is stopped. */
  timeoutMs?: number;
}

/** Where programs are looked for: where `mlc` is said to be, where the bot's `node` is, then as for the bot itself. */
function searchPath({ env, mlcPath }: ShellOptions): string {
  const folders = [
    // A bare name, such as `mlc`, is one that the PATH already finds.
    mlcPath?.includes(sep) ? resolve(dirname(mlcPath)) : undefined,
    dirname(process.execPath),
    ...(env.PATH?.split(delimiter) ?? []),
  ].filter((folder: string | undefined): folder is string => folder !== undefined && isAbsolute(folder));
  return [...new Set(folders)].join(delimiter);
}

/**
 * Runs command lines with bash. The environment is made here rather than taken from a login: no file of the owner's
 * shell is read, and no key or token of the bot is passed on. What a command prints is redacted, but a command has
 * the rights of the bot's user: what that user can read, it can read.
 *
 * Who may run what is not decided here: `MalachiteGate` is the only caller, after the owner's confirmation.
 */
export class Shell {
  /**
   * @param options Where `mlc` and the profile are.
   */
  constructor(
    /** Where `mlc` and the profile are. */
    private readonly options: ShellOptions,
  ) {}

  /**
   * Runs one command line.
   *
   * @param command What bash is given.
   * @returns What it printed; `isError` when any part of a pipeline failed or it was stopped.
   */
  run(command: string): Promise<ToolResult> {
    const { env, timeoutMs } = this.options;
    const profile = resolve(this.options.profilePath);
    const program = new Program({
      command: BASH,
      // `pipefail`: without it `failing | head` reports success.
      commandArgs: ['--noprofile', '--norc', '-o', 'pipefail', '-c', '--'],
      env,
      keep: KEPT,
      set: {
        PATH: searchPath(this.options),
        // Bash reads this file before a command that is not typed at a prompt.
        ...(existsSync(profile) ? { BASH_ENV: profile } : {}),
        NO_COLOR: '1',
        PAGER: 'cat',
        GIT_PAGER: 'cat',
        GIT_TERMINAL_PROMPT: '0',
        MLC_NO_AUTOSTART: '1',
      },
      cwd: env.HOME ?? homedir(),
      ownGroup: true,
      notStarted: `Could not run \`${BASH}\`.`,
      timeoutMs,
    });
    return program.run([command]);
  }
}

/**
 * Gives the bot a shell when its computer has bash. A few have none, Windows above all, and there the model is not
 * offered what could only fail.
 *
 * @param options Where `mlc` and the profile are.
 * @returns The shell, or nothing.
 */
export function shellFor(options: ShellOptions): Shell | undefined {
  return hasProgram(BASH, options.env) ? new Shell(options) : undefined;
}
