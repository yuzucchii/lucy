import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Program } from '../src/malachite/program';
import { GitPush } from '../src/malachite/push';
import { fakeCli, type FakeCli } from './fakeCli';

/** A project folder with a git remote on this machine, and a bot side that pushes it. */
export interface FakeProject {
  /** The fake `mlc`, which knows the project as `demo` and exports it. */
  mlc: FakeCli;
  /** The bot's push, with the real `git`. */
  push: GitPush;
  /** The project folder. */
  root: string;
  /** Runs `git` in the project folder and gives what it printed. */
  inProject: (...args: string[]) => string;
  /** Runs `git` in the remote and gives what it printed. */
  inRemote: (...args: string[]) => string;
  /**
   * Makes exactly these files the next ones the export holds: they are committed in the project folder, which the
   * fake `mlc` exports as it is.
   */
  write: (files: Record<string, string>) => void;
  /** Puts a commit of exactly these files on a branch of the remote, with a history of its own. */
  remoteHolds: (branch: string, files: Record<string, string>) => string;
}

/** The variables `git` gets in tests: nothing of the machine's own settings, and no identity. */
const PLAIN_ENV = {
  PATH: process.env.PATH,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_TERMINAL_PROMPT: '0',
};

/** As {@link PLAIN_ENV}, with the author of the commits a test makes itself. */
const AUTHOR_ENV = {
  ...PLAIN_ENV,
  GIT_AUTHOR_NAME: 'Malachite',
  GIT_AUTHOR_EMAIL: 'malachite@localhost',
  GIT_COMMITTER_NAME: 'Malachite',
  GIT_COMMITTER_EMAIL: 'malachite@localhost',
};

function git(folder: string, ...args: string[]): string {
  return execFileSync('git', ['-C', folder, ...args], { env: AUTHOR_ENV, encoding: 'utf8', stdio: 'pipe' }).trim();
}

/** Replaces what a working folder tracks with these files and commits that. */
function commitFiles(folder: string, files: Record<string, string>): string {
  git(folder, 'rm', '-r', '--quiet', '--ignore-unmatch', '.');
  for (const [name, content] of Object.entries(files)) writeFileSync(join(folder, name), content);
  if (Object.keys(files).length) git(folder, 'add', '--', ...Object.keys(files));
  git(folder, 'commit', '--quiet', '--allow-empty', '-m', 'agent: work of an agent');
  return git(folder, 'rev-parse', 'HEAD');
}

/**
 * Makes a repository with one commit and an identity of its own, and an empty bare one as its `origin`.
 *
 * @returns The project.
 */
export function fakeProject(): FakeProject {
  const base = mkdtempSync(join(tmpdir(), 'fake-project-'));
  const root = join(base, 'project');
  const remote = join(base, 'remote.git');
  git(base, 'init', '--quiet', '--bare', remote);
  git(base, 'init', '--quiet', root);
  git(root, 'config', 'user.name', 'Host');
  git(root, 'config', 'user.email', 'host@example.invalid');
  git(root, 'remote', 'add', 'origin', remote);
  commitFiles(root, { 'app.txt': 'first\n' });

  const mlc = fakeCli({ env: { ...PLAIN_ENV, FAKE_PROJECT_ROOT: root } });
  const program = new Program({ command: 'git', env: PLAIN_ENV, notStarted: 'Could not run `git`.' });
  return {
    mlc,
    push: new GitPush(mlc.cli, program),
    root,
    inProject: (...args: string[]): string => git(root, ...args),
    inRemote: (...args: string[]): string => git(remote, ...args),
    write: (files: Record<string, string>): void => {
      commitFiles(root, files);
    },
    remoteHolds: (branch: string, files: Record<string, string>): string => {
      const other = mkdtempSync(join(base, 'other-'));
      git(base, 'init', '--quiet', other);
      const head = commitFiles(other, files);
      git(other, 'push', '--quiet', remote, `HEAD:refs/heads/${branch}`);
      return head;
    },
  };
}
