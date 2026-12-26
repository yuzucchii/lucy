import { execFileSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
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
  /** Runs `git` in the project folder and gives what it printed. */
  inProject: (...args: string[]) => string;
  /** Runs `git` in the remote and gives what it printed. */
  inRemote: (...args: string[]) => string;
}

/** The variables `git` gets in tests: nothing of the machine's own settings. */
const GIT_ENV = {
  PATH: process.env.PATH,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_TERMINAL_PROMPT: '0',
};

/**
 * Makes a repository with one commit and an empty bare one as its `origin`.
 *
 * @returns The project.
 */
export function fakeProject(): FakeProject {
  const base = mkdtempSync(join(tmpdir(), 'fake-project-'));
  const root = join(base, 'project');
  const remote = join(base, 'remote.git');
  const git = (folder: string, ...args: string[]): string =>
    execFileSync('git', ['-C', folder, ...args], { env: GIT_ENV, encoding: 'utf8', stdio: 'pipe' }).trim();
  git(base, 'init', '--quiet', '--bare', remote);
  git(base, 'init', '--quiet', root);
  git(root, 'commit', '--quiet', '--allow-empty', '-m', 'first');
  git(root, 'remote', 'add', 'origin', remote);

  const mlc = fakeCli({ env: { ...GIT_ENV, FAKE_PROJECT_ROOT: root } });
  const program = new Program({ command: 'git', env: GIT_ENV, notStarted: 'Could not run `git`.' });
  return {
    mlc,
    push: new GitPush(mlc.cli, program),
    inProject: (...args: string[]): string => git(root, ...args),
    inRemote: (...args: string[]): string => git(remote, ...args),
  };
}
