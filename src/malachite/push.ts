import { z } from 'zod';
import { Refusal } from '../refusal';
import type { MlcCli } from './cli';
import type { DiscoveredTool, ToolArguments, ToolResult } from './client';
import { formatCommand } from './commandLine';
import type { Program } from './program';

/** The name under which the model is given the push. No tool of Malachite has it. */
export const PUSH_TOOL = 'git_push';

/** The git branch `mlc vcs export` writes Malachite's main to, and the default name for it on the remote. */
export const EXPORT_BRANCH = 'malachite/main';

/** The one remote that is pushed to. The host sets it up in the project's repository. */
export const PUSH_REMOTE = 'origin';

/**
 * A branch name that stays one name inside a refspec: no `:` or `+`, so that a push can neither be forced nor delete
 * anything. What else git allows as a name is left to git.
 */
const BRANCH = /^(?!-)[A-Za-z0-9._/-]{1,200}$/;

/** What a push needs. */
export const pushArgumentsSchema = z.strictObject({
  project: z.string().min(1).max(200).regex(/^[^-]/, 'A project name does not start with "-".'),
  branch: z.string().regex(BRANCH, 'That is not a branch name.').default(EXPORT_BRANCH),
});

/** Which project to push, and to which branch of its remote. */
export type PushRequest = z.infer<typeof pushArgumentsSchema>;

/** `mlc --json cat ls`: the projects and their folders. */
const projectsSchema = z.array(z.object({ name: z.string(), root: z.string().min(1) }));

/** A user name or token written into an address. */
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/'"]+@/gi;

/** Which commit goes where on the remote. */
function refspec(branch: string): string {
  return `refs/heads/${EXPORT_BRANCH}:refs/heads/${branch}`;
}

/**
 * Reads the arguments of a call of {@link PUSH_TOOL}.
 *
 * @param args What was passed.
 * @returns The request, or nothing when the arguments do not fit.
 */
export function readPushArguments(args: ToolArguments): PushRequest | undefined {
  return pushArgumentsSchema.safeParse(args).data;
}

/**
 * What a push runs, to be shown before it is confirmed.
 *
 * @param request The project and branch.
 * @returns The two commands, one per line. The folder of the project is left out.
 */
export function pushCommands({ project, branch }: PushRequest): string {
  return [
    formatCommand(['vcs', 'export', project]),
    formatCommand(['push', PUSH_REMOTE, refspec(branch)], 'git'),
  ].join('\n');
}

/** The push as the model is offered it. */
export const PUSH_DEFINITION: DiscoveredTool = {
  name: PUSH_TOOL,
  description: [
    "Publishes a project: exports Malachite's main branch of it as a git commit and pushes that to the remote",
    `\`${PUSH_REMOTE}\` of the project's repository. Never forced. Waits for the owner's confirm button.`,
    "Only what is merged into the project's main is exported. The exported history is Malachite's own, so a branch",
    "of the repository with other history refuses it; keep the default branch name unless the remote is empty or",
    'the owner names another.',
  ].join(' '),
  inputSchema: {
    type: 'object',
    properties: {
      project: { type: 'string', description: 'The name of the Malachite project.' },
      branch: { type: 'string', description: `The branch on the remote. Default: ${EXPORT_BRANCH}.` },
    },
    required: ['project'],
    additionalProperties: false,
  },
};

/**
 * Pushes a project to its git remote. Malachite has no command that does, so this runs `mlc vcs export` and then
 * `git push` in the project's folder, with the credentials the host has set up for git. The bot never sees them.
 *
 * Who may push is not decided here: `MalachiteGate` is the only caller.
 */
export class GitPush {
  /**
   * @param cli Malachite's command line, which knows the projects and exports them.
   * @param git The `git` program.
   */
  constructor(
    /** Malachite's command line. */
    private readonly cli: MlcCli,
    /** The `git` program. */
    private readonly git: Program,
  ) {}

  /**
   * Exports the project's main branch and pushes it.
   *
   * @param request The project and branch.
   * @returns What both printed; `isError` when one failed. Nothing is pushed when the export fails.
   */
  async push({ project, branch }: PushRequest): Promise<ToolResult> {
    const listed = await this.cli.run(['--json', 'cat', 'ls']);
    if (listed.isError) return listed;
    const projects = projectsSchema.parse(JSON.parse(listed.text));
    const found = projects.find((candidate: z.infer<typeof projectsSchema>[number]): boolean => candidate.name === project);
    if (!found) throw new Refusal(`Malachite has no project called \`${project}\`.`);
    const exported = await this.cli.run(['vcs', 'export', found.name]);
    if (exported.isError) return exported;
    const pushed = await this.git.run(['-C', found.root, 'push', PUSH_REMOTE, refspec(branch)]);
    return {
      // git leaves credentials out of most of what it prints; this does not rely on it.
      text: `${exported.text}\n${pushed.text}`.replace(URL_CREDENTIALS, '$1***@'),
      isError: pushed.isError,
    };
  }
}
