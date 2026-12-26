import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { apiUser, type DispatchResult } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { callCard } from '../src/discord/confirmCard';
import { formatCommand } from '../src/malachite/commandLine';
import { Program } from '../src/malachite/program';
import {
  GitPush,
  type PreparedPush,
  PUSH_TOOL,
  pushArgumentsSchema,
  pushCommand,
  type PushRequest,
  readPushArguments,
} from '../src/malachite/push';
import { ALICE, OWNER, setup, type Source, type TestWorld } from './fakeDiscord';
import { fakeCli } from './fakeCli';
import { type FakeCard, readCard } from './fakeMalachite';
import { fakeProject, type FakeProject } from './fakeProject';

type ApiUser = ReturnType<typeof apiUser>;

const demo: PushRequest = { project: 'demo', branch: 'main' };

/** Who made a commit of the remote, and with what message. */
const WHO = '%an <%ae> | %cn <%ce> | %s';
const HOST = 'Host <host@example.invalid>';

describe('the push', () => {
  let project: FakeProject;
  beforeEach(() => {
    project = fakeProject();
  });

  const publish = async (request: PushRequest = demo): Promise<PreparedPush> => {
    const prepared = await project.push.prepare(request);
    const result = await project.push.push(prepared);
    expect(result.isError).toBe(false);
    return prepared;
  };
  const remote = (...args: string[]): string => project.inRemote(...args);
  const files = (commit: string): string[] => remote('ls-tree', '-r', '--name-only', commit).split('\n');

  test('preparing exports the project and pushes nothing', async () => {
    const prepared = await project.push.prepare(demo);

    expect(project.mlc.runs()).toEqual([
      ['--json', 'cat', 'ls'],
      ['vcs', 'export', 'demo'],
    ]);
    expect(remote('for-each-ref')).toBe('');
    expect(pushCommand(prepared)).toBe(`git push --no-follow-tags origin ${prepared.commit}:refs/heads/main`);
  });

  test('gives an empty remote one commit without a parent, under the identity of the repository', async () => {
    const prepared = await publish();

    expect(prepared).toMatchObject({ base: undefined, deletes: [] });
    expect(remote('rev-parse', 'refs/heads/main')).toBe(prepared.commit);
    // One commit: none of the exported history, which Malachite wrote, comes with it.
    expect(remote('log', '--format=' + WHO, 'main')).toBe(`${HOST} | ${HOST} | Initial commit`);
    expect(remote('rev-parse', 'main^{tree}')).toBe(project.inProject('rev-parse', 'malachite/main^{tree}'));
  });

  test('goes on top of a history of its own, and says which files that history would lose', async () => {
    const theirs = project.remoteHolds('main', { 'README.md': 'theirs', LICENSE: 'theirs', 'app.txt': 'theirs' });
    project.write({ 'app.txt': 'ours', 'new.txt': 'ours' });

    const prepared = await publish();

    expect(prepared.base).toBe(theirs);
    expect(prepared.deletes).toEqual(['LICENSE', 'README.md']);
    expect(remote('rev-parse', 'main^')).toBe(theirs);
    expect(files('main')).toEqual(['app.txt', 'new.txt']);
    expect(remote('log', '-1', '--format=' + WHO, 'main')).toBe(`${HOST} | ${HOST} | Update`);
    expect(remote('rev-list', '--count', 'main')).toBe('2');
  });

  test('adds a second update as one more commit', async () => {
    project.write({ 'app.txt': 'one', 'old.txt': 'one' });
    const first = await publish();
    project.write({ 'app.txt': 'two' });
    project.write({ 'app.txt': 'three' });

    const second = await publish();

    expect(second.base).toBe(first.commit);
    expect(second.deletes).toEqual(['old.txt']);
    expect(remote('rev-list', '--count', 'main')).toBe('2');
    expect(remote('show', 'main:app.txt')).toBe('three');
  });

  test('counts a renamed file as deleted, and names it whatever it is called', async () => {
    project.write({ 'with space\nand line.txt': 'the same content' });
    await publish();
    project.write({ 'renamed.txt': 'the same content' });

    const prepared = await project.push.prepare(demo);
    const card = callCard({ id: '1', push: prepared }, { tool: PUSH_TOOL, args: demo });

    expect(prepared.deletes).toEqual(['with space\nand line.txt']);
    // On one line: a name cannot pass itself off as part of the card.
    expect(card.content).toContain('"with space\\nand line.txt"');
  });

  test('attaches a long list of deleted files, and still says how many', async () => {
    const many = Array.from({ length: 200 }, (_: unknown, i: number): string => `file-number-${i}.txt`);
    project.remoteHolds('main', Object.fromEntries(many.map((name: string): [string, string] => [name, name])));

    const prepared = await project.push.prepare(demo);
    const card = callCard({ id: '1', push: prepared }, { tool: PUSH_TOOL, args: demo });

    expect(card.content).toContain('This deletes 200 files');
    expect(card.content.length).toBeLessThanOrEqual(2000);
    expect(String(card.files[0]?.data.resolvable)).toContain('file-number-199.txt');
  });

  test('has nothing to push when the branch holds the same files', async () => {
    await publish();

    await expect(project.push.prepare(demo)).rejects.toThrow('nothing to push');
  });

  test('never forces: a branch that moved on since it was looked at stays as it is', async () => {
    await publish();
    project.write({ 'app.txt': 'ours' });
    const prepared = await project.push.prepare(demo);
    project.inRemote('update-ref', '-d', 'refs/heads/main');
    const theirs = project.remoteHolds('main', { 'app.txt': 'theirs' });

    const result = await project.push.push(prepared);

    expect(result.isError).toBe(true);
    expect(result.text).toContain('rejected');
    expect(remote('rev-parse', 'main')).toBe(theirs);
  });

  test('leaves the working branch, the index and uncommitted files as they are', async () => {
    project.remoteHolds('main', { 'README.md': 'theirs' });
    writeFileSync(join(project.root, 'app.txt'), 'changed, not committed');
    writeFileSync(join(project.root, 'staged.txt'), 'staged');
    project.inProject('add', 'staged.txt');
    writeFileSync(join(project.root, 'untracked.txt'), 'untracked');
    const state = (): string[] => [
      project.inProject('rev-parse', '--abbrev-ref', 'HEAD'),
      project.inProject('rev-parse', 'HEAD'),
      project.inProject('status', '--porcelain'),
      project.inProject('diff'),
    ];
    const before = state();

    await publish();

    expect(state()).toEqual(before);
    expect(files('main')).toEqual(['app.txt']);
    expect(remote('show', 'main:app.txt')).toBe('first');
  });

  test('publishes under no made-up identity when the repository has none', async () => {
    project.inProject('config', '--unset', 'user.name');
    project.inProject('config', '--unset', 'user.email');

    await expect(project.push.prepare(demo)).rejects.toThrow(/identity|auto-detection/i);
    expect(remote('for-each-ref')).toBe('');
  });

  test('does not push to another address than the one it compares with', async () => {
    project.inProject('config', 'remote.origin.pushurl', project.root);

    await expect(project.push.prepare(demo)).rejects.toThrow('separate push address');
  });

  test('makes nothing when the export fails or there is no such project', async () => {
    await expect(project.push.prepare({ ...demo, project: 'broken' })).rejects.toThrow('no changesets');
    await expect(project.push.prepare({ ...demo, project: 'nope' })).rejects.toThrow('no project called `nope`');

    expect(remote('for-each-ref')).toBe('');
  });

  test.each(['https://bot:hunter2-token@127.0.0.1:1/repo.git', 'https://hunter2-token@127.0.0.1:1/repo.git'])(
    'does not show credentials that are written into the address %s',
    async (url) => {
      project.inProject('remote', 'set-url', 'origin', url);

      await expect(project.push.prepare(demo)).rejects.toThrow('127.0.0.1');
      await expect(project.push.prepare(demo)).rejects.not.toThrow('hunter2');
    },
  );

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
    await expect(missing.prepare(demo)).rejects.toThrow('Could not run `git`.');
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
    expect(readPushArguments({ project: 'demo' })).toEqual({ project: 'demo', branch: 'malachite/main' });
    expect(readPushArguments({ project: '--help' })).toBeUndefined();
    expect(readPushArguments({ project: 'demo', remote: 'https://elsewhere.example' })).toBeUndefined();
    expect(pushArgumentsSchema.safeParse({}).success).toBe(false);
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

  test('/push shows what it would delete, and pushes only once the owner confirms', async () => {
    const theirs = project.remoteHolds('main', { 'README.md': 'theirs', 'app.txt': 'theirs' });

    const proposed = await push({ project: 'demo', branch: 'main' });
    const card: FakeCard = readCard(proposed.edits.at(-1));

    expect(proposed.ephemeral).toBe(true);
    expect(card.content).toContain(`\`main\` of \`origin\`? One new commit with the exported files goes on top of \`${theirs.slice(0, 12)}\``);
    expect(card.content).toContain('This deletes 1 file that is there now');
    expect(card.content).toContain('README.md');
    expect(card.content).toContain('git push --no-follow-tags origin ');
    expect(project.inRemote('rev-parse', 'main')).toBe(theirs);
    const proposal = card.confirm.split(':').at(-1) ?? '';
    await expect(world.services.gate.confirm(ALICE.id, proposal)).rejects.toThrow('Only the owner');
    expect(project.inRemote('rev-parse', 'main')).toBe(theirs);

    const done = await press(OWNER, card.confirm);

    expect(done.edits.at(-1)?.content).toContain('`git_push` ran.');
    expect(project.inRemote('rev-parse', 'main^')).toBe(theirs);
    expect((await press(OWNER, card.confirm)).followups[0]?.content).toContain('already used');
  });

  test('/push says when the branch is new and nothing is deleted', async () => {
    const card = readCard((await push({ project: 'demo' })).edits.at(-1));

    expect(card.content).toContain('starts the branch');
    expect(card.content).not.toContain('delete');
    expect(published()).toBe('');
    await press(OWNER, card.confirm);
    expect(published()).toBe('refs/heads/malachite/main');
  });

  test('/push is for the owner alone, and refuses what is no branch', async () => {
    expect((await push({ project: 'demo' }, ALICE)).content).toContain('Only the owner');
    expect((await push({ project: 'demo', branch: '+main' })).edits.at(-1)?.content).toContain('not a branch name');
    expect(project.mlc.runs()).toEqual([]);
  });

  test('a push the model asks for waits for the button, and the model hears what came of it', async () => {
    world.model.state.turns = [[{ name: PUSH_TOOL, args: { project: 'demo' } }]];

    await world.post('publish the demo project', { author: OWNER, mention: true });
    const card = readCard(world.sent().at(-1));

    expect(card.content).toContain('Publish `demo`');
    expect(published()).toBe('');

    await press(OWNER, card.confirm);

    expect(published()).toBe('refs/heads/malachite/main');
    expect(JSON.stringify(world.model.requests.at(-1)?.messages)).toContain('exported main');
  });

  test('the model hears why a push it asks for cannot be made, and no button is shown', async () => {
    world.model.state.turns = [[{ name: PUSH_TOOL, args: { project: 'broken' } }]];

    await world.post('publish the broken project', { author: OWNER, mention: true });

    expect(JSON.stringify(world.model.requests.at(-1)?.messages)).toContain('no changesets');
    expect(world.sent().at(-1)?.components ?? []).toEqual([]);
    expect(published()).toBe('');
  });

  test('a bot without a command line cannot push', async () => {
    const bare = await setup({ cli: fakeCli().cli });

    const source: Source = { user: OWNER, guildId: bare.guild.id, channel: bare.general };

    const result = await bare.bot.slash({ name: 'push', options: { project: 'demo' }, ...source });

    expect(result.edits.at(-1)?.content).toContain('cannot push');
    await bare.bot.close();
    await bare.services.store.close();
  });
});
