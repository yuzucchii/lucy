import { apiUser, type DispatchResult } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { formatCommand } from '../src/malachite/commandLine';
import { Program } from '../src/malachite/program';
import {
  GitPush,
  PUSH_TOOL,
  pushArgumentsSchema,
  pushCommands,
  type PushRequest,
  readPushArguments,
} from '../src/malachite/push';
import { ALICE, OWNER, setup, type Source, type TestWorld } from './fakeDiscord';
import { fakeCli } from './fakeCli';
import { type FakeCard, readCard } from './fakeMalachite';
import { fakeProject, type FakeProject } from './fakeProject';

type ApiUser = ReturnType<typeof apiUser>;

const demo: PushRequest = { project: 'demo', branch: 'malachite/main' };

describe('the push', () => {
  let project: FakeProject;
  beforeEach(() => {
    project = fakeProject();
  });

  test('exports the project and pushes that to the branch of the remote', async () => {
    const result = await project.push.push(demo);

    expect(result.isError).toBe(false);
    expect(project.mlc.runs()).toEqual([
      ['--json', 'cat', 'ls'],
      ['vcs', 'export', 'demo'],
    ]);
    expect(project.inRemote('rev-parse', 'refs/heads/malachite/main')).toBe(project.inProject('rev-parse', 'HEAD'));
  });

  test('takes another branch name, as for an empty remote', async () => {
    await project.push.push({ project: 'demo', branch: 'main' });

    expect(project.inRemote('for-each-ref', '--format=%(refname)')).toBe('refs/heads/main');
  });

  test('never forces: a branch with other history stays as it is', async () => {
    await project.push.push(demo);
    const published = project.inRemote('rev-parse', 'refs/heads/malachite/main');
    project.inProject('checkout', '--quiet', '--orphan', 'other');
    project.inProject('commit', '--quiet', '--allow-empty', '-m', 'unrelated');

    const result = await project.push.push(demo);

    expect(result.isError).toBe(true);
    expect(result.text).toContain('rejected');
    expect(project.inRemote('rev-parse', 'refs/heads/malachite/main')).toBe(published);
  });

  test('pushes nothing when the export fails or there is no such project', async () => {
    const failed = await project.push.push({ ...demo, project: 'broken' });
    await expect(project.push.push({ ...demo, project: 'nope' })).rejects.toThrow('no project called `nope`');

    expect(failed.isError).toBe(true);
    expect(failed.text).toContain('no changesets');
    expect(project.inRemote('for-each-ref')).toBe('');
  });

  test('does not show credentials that are written into the address of the remote', async () => {
    project.inProject('remote', 'set-url', 'origin', 'https://bot:hunter2-token@127.0.0.1:1/repo.git');

    const result = await project.push.push(demo);

    expect(result.isError).toBe(true);
    expect(result.text).not.toContain('hunter2');
  });

  test('runs git without the keys of the bot, and fails instead of asking', async () => {
    const node = new Program({
      command: process.execPath,
      env: { PATH: process.env.PATH, DISCORD_API_KEY: 'dummy-token-value' },
      set: { GIT_TERMINAL_PROMPT: '0' },
      notStarted: 'no node',
    });

    const result = await node.run(['-p', 'Object.keys(process.env).join()']);

    expect(result.text).toContain('GIT_TERMINAL_PROMPT');
    expect(result.text).not.toContain('DISCORD_API_KEY');
    const missing = new GitPush(
      project.mlc.cli,
      new Program({ command: '/nowhere/private/git', env: {}, notStarted: 'Could not run `git`.' }),
    );
    await expect(missing.push(demo)).rejects.toThrow('Could not run `git`.');
  });

  test.each([
    'main:refs/heads/x',
    '+main',
    ':main',
    '-f',
    '--delete',
    'a b',
    '',
  ])('refuses %o as a branch name', (branch) => {
    expect(readPushArguments({ project: 'demo', branch })).toBeUndefined();
  });

  test('reads its arguments, the branch being the exported one unless named', () => {
    expect(readPushArguments({ project: 'demo' })).toEqual(demo);
    expect(readPushArguments({ project: '--help' })).toBeUndefined();
    expect(readPushArguments({ project: 'demo', remote: 'https://elsewhere.example' })).toBeUndefined();
    expect(pushArgumentsSchema.safeParse({}).success).toBe(false);
    expect(pushCommands(demo)).toBe(
      'mlc vcs export demo\ngit push origin refs/heads/malachite/main:refs/heads/malachite/main',
    );
    expect(formatCommand(['a b'], 'git')).toBe('git "a b"');
  });
});

describe('pushing from Discord', () => {
  let project: FakeProject;
  let world: TestWorld;
  beforeEach(async () => {
    project = fakeProject();
    world = await setup({ cli: project.mlc.cli, push: project.push });
  });
  afterEach(async () => {
    await world.bot.close();
    await world.services.store.close();
  });

  const from = (user: ApiUser): Source => ({ user, guildId: world.guild.id, channel: world.general });
  const push = (options: Record<string, string>, user: ApiUser = OWNER): Promise<DispatchResult> =>
    world.bot.slash({ name: 'push', options, ...from(user) });
  const press = (user: ApiUser, customId: string): Promise<DispatchResult> =>
    world.bot.clickButton(customId, { ...from(user), allowSyntheticSource: true });
  const published = (): string => project.inRemote('for-each-ref', '--format=%(refname)');

  test('/push shows the commands, and runs them only once the owner confirms', async () => {
    const proposed = await push({ project: 'demo' });
    const card: FakeCard = readCard(proposed.messages[0]);

    expect(proposed.ephemeral).toBe(true);
    expect(card.content).toContain('mlc vcs export demo\ngit push origin refs/heads/malachite/main:');
    expect(project.mlc.runs()).toEqual([]);
    const proposal = card.confirm.split(':').at(-1) ?? '';
    await expect(world.services.gate.confirm(ALICE.id, proposal)).rejects.toThrow('Only the owner');
    expect(published()).toBe('');

    const done = await press(OWNER, card.confirm);

    expect(done.edits.at(-1)?.content).toContain('`git_push` ran.');
    expect(published()).toBe('refs/heads/malachite/main');
    expect((await press(OWNER, card.confirm)).followups[0]?.content).toContain('already used');
  });

  test('/push is for the owner alone, and refuses what is no branch', async () => {
    expect((await push({ project: 'demo' }, ALICE)).content).toContain('Only the owner');
    expect((await push({ project: 'demo', branch: '+main' })).content).toContain('not a branch name');
    expect(project.mlc.runs()).toEqual([]);
  });

  test('a push the model asks for waits for the button, and the model hears what came of it', async () => {
    world.model.state.turns = [[{ name: PUSH_TOOL, args: { project: 'demo' } }]];

    await world.post('publish the demo project', { author: OWNER, mention: true });
    const card = readCard(world.sent().at(-1));

    expect(card.content).toContain('Publish this project?');
    expect(published()).toBe('');

    await press(OWNER, card.confirm);

    expect(published()).toBe('refs/heads/malachite/main');
    expect(JSON.stringify(world.model.requests.at(-1)?.messages)).toContain('exported main');
  });

  test('a bot without a command line cannot push', async () => {
    const bare = await setup({ cli: fakeCli().cli });

    const source: Source = { user: OWNER, guildId: bare.guild.id, channel: bare.general };

    const result = await bare.bot.slash({ name: 'push', options: { project: 'demo' }, ...source });

    expect(result.content).toContain('cannot push');
    await bare.bot.close();
    await bare.services.store.close();
  });
});
