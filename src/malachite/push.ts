import { z } from 'zod';
import { Refusal } from '../refusal';
import type { MlcCli } from './cli';
import { type DiscoveredTool, MalachiteError, type ToolArguments, type ToolResult } from './client';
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

/** A push that is ready: what is shown is made from this, and exactly this is pushed once it is confirmed. */
export interface PreparedPush {
  /** The Malachite project. */
  project: string;
  /** The branch on the remote. */
  branch: string;
  /** The project's folder. It is never shown. */
  root: string;
  /** The new commit, which holds exactly the exported files. */
  commit: string;
  /** The head of the branch on the remote, which the new commit continues; absent when there is no such branch. */
  base?: string;
  /** The files the branch holds now and the new commit does not. */
  deletes: string[];
  /** What the export printed. */
  exported: string;
}

/** `mlc --json cat ls`: the projects and their folders. */
const projectsSchema = z.array(z.object({ name: z.string(), root: z.string().min(1) }));

/** A user name or token written into an address. */
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/'"]+@/gi;

/** git leaves credentials out of most of what it prints; this does not rely on it. */
function withoutCredentials(text: string): string {
  return text.replace(URL_CREDENTIALS, '$1***@');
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
 * What a confirmed push runs.
 *
 * @param push The prepared push.
 * @returns The command. The folder of the project is left out.
 */
export function pushCommand({ commit, branch }: PreparedPush): string {
  return formatCommand(['push', '--no-follow-tags', PUSH_REMOTE, `${commit}:refs/heads/${branch}`], 'git');
}

/** The push as the model is offered it. */
export const PUSH_DEFINITION: DiscoveredTool = {
  name: PUSH_TOOL,
  description: [
    "Publishes a project: exports Malachite's main branch of it and pushes its files as one new commit on top of the",
    `branch of the remote \`${PUSH_REMOTE}\` of the project's repository, under the repository's git identity.`,
    'Malachite\'s own history is not published. Never forced. Files the branch has and the export lacks are deleted',
    "by the new commit; the owner is shown them and has to press the confirm button. Only what is merged into the",
    "project's main is exported.",
  ].join(' '),
  inputSchema: {
    type: 'object',
    properties: {
      project: { type: 'string', description: 'The name of the Malachite project.' },
      branch: { type: 'string', description: `The branch on the remote, such as main. Default: ${EXPORT_BRANCH}.` },
    },
    required: ['project'],
    additionalProperties: false,
  },
};

/**
 * Publishes a project to its git remote. Malachite has no command that does, so this runs `mlc vcs export`, puts the
 * exported files into one new commit on the remote branch's head and pushes that, with the identity and credentials
 * the host has set up for git. The bot never sees the credentials. No branch, file or index of the project's folder
 * is touched; only the export writes its own branch.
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
   * Exports the project's main branch and makes the commit that would be pushed. Nothing is pushed.
   *
   * @param request The project and branch.
   * @returns The push, ready to be shown and confirmed.
   */
  async prepare({ project, branch }: PushRequest): Promise<PreparedPush> {
    const listed = await this.mlc(['--json', 'cat', 'ls']);
    const projects = projectsSchema.parse(JSON.parse(listed));
    const found = projects.find((candidate: z.infer<typeof projectsSchema>[number]): boolean => candidate.name === project);
    if (!found) throw new Refusal(`Malachite has no project called \`${project}\`.`);
    const exported = await this.mlc(['vcs', 'export', found.name]);
    const { root } = found;
    const tree = await this.line(root, 'rev-parse', '--verify', `refs/heads/${EXPORT_BRANCH}^{tree}`);

    // What the commit is compared with and put on has to be what is pushed to.
    const separate = await this.line(root, 'config', '--default', '', '--get', `remote.${PUSH_REMOTE}.pushurl`);
    if (separate) {
      throw new Refusal(
        `\`${PUSH_REMOTE}\` has a separate push address (\`remote.${PUSH_REMOTE}.pushurl\`), so the bot cannot tell ` +
          'what a push there would replace. Remove that setting to push from here.',
      );
    }
    const ref = `refs/heads/${branch}`;
    const base = await this.head(root, ref);
    let deletes: string[] = [];
    if (base !== undefined) {
      const fetch = ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules'];
      await this.run(root, ...fetch, PUSH_REMOTE, ref);
      if ((await this.line(root, 'rev-parse', '--verify', `${base}^{tree}`)) === tree) {
        throw new Refusal(
          `\`${branch}\` on \`${PUSH_REMOTE}\` already holds exactly these files, so there is nothing to push.`,
        );
      }
      const compare = ['diff-tree', '-r', '-z', '--name-only', '--no-renames', '--diff-filter=D'];
      deletes = (await this.run(root, ...compare, base, tree)).split('\0').filter(Boolean);
    }

    const onBase = base === undefined ? [] : ['-p', base];
    const message = base === undefined ? 'Initial commit' : 'Update';
    // Without a configured identity git would make one from the names of the user and the machine, and publish it.
    const commit = await this.line(
      root,
      '-c',
      'user.useConfigOnly=true',
      'commit-tree',
      tree,
      ...onBase,
      '-m',
      message,
    );
    return { project: found.name, branch, root, commit, base, deletes, exported };
  }

  /**
   * Pushes what was prepared. git refuses it when the branch has moved on since, as nothing is forced.
   *
   * @param push The prepared push.
   * @returns What the export and the push printed; `isError` when the push failed.
   */
  async push({ root, commit, branch, exported }: PreparedPush): Promise<ToolResult> {
    const refspec = `${commit}:refs/heads/${branch}`;
    const pushed = await this.git.run(['-C', root, 'push', '--no-follow-tags', PUSH_REMOTE, refspec]);
    return { text: withoutCredentials(`${exported}\n${pushed.text}`), isError: pushed.isError };
  }

  /** The commit the branch is at on the remote, or nothing when the remote has no such branch. */
  private async head(root: string, ref: string): Promise<string | undefined> {
    const listed = await this.run(root, 'ls-remote', PUSH_REMOTE, ref);
    // The name given to `ls-remote` also matches the end of longer names.
    const line = listed.split('\n').find((candidate: string): boolean => candidate.split('\t')[1] === ref);
    return line?.split('\t')[0];
  }

  /** Runs one command of `mlc` that has to succeed, and gives what it printed. */
  private async mlc(args: readonly string[]): Promise<string> {
    const { text, isError } = await this.cli.run(args);
    if (isError) throw new MalachiteError(withoutCredentials(text));
    return text;
  }

  /** Runs `git` in the project's folder; it has to succeed. Gives its standard output. */
  private async run(root: string, ...args: string[]): Promise<string> {
    const { text, isError, stdout } = await this.git.output(['-C', root, ...args]);
    if (isError) throw new MalachiteError(withoutCredentials(text));
    return stdout;
  }

  /** As {@link GitPush.run}, for a command that prints one line. */
  private async line(root: string, ...args: string[]): Promise<string> {
    return (await this.run(root, ...args)).trim();
  }
}
