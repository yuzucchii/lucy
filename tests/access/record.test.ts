import type { ApiUser, DispatchResult } from '@slipher/testing';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { openDatabase } from '../../src/database';
import type { Prisma } from '../../src/generated/prisma/client';
import { MlcCli } from '../../src/malachite/cli';
import { Malachite } from '../../src/malachite/client';
import { GitPush } from '../../src/malachite/push';
import { Shell } from '../../src/malachite/shell';
import { addAuditEvent } from '../../src/models/auditEvent';
import { AgentChannelStore } from '../../src/storage/agentChannelStore';
import { SpawnLog } from '../../src/storage/spawnLog';
import { BOB, OWNER, setup, type TestWorld } from '../fakeDiscord';
import { fakeMalachite, readCard } from '../fakeMalachite';
import { fakeProject } from '../fakeProject';
import { fakeAgent, permission, request } from '../fakeReplyAgent';
import { PATIENCE_MS } from '../helpers';

/** A key by its shape, put together here so that nobody takes it for a real one. */
const KEY = ['sk', 'a'.repeat(24)].join('-');

describe('the record of what is done on the owner\'s computer from Discord', () => {
  let world: TestWorld;
  afterEach(async () => {
    await world.bot.close();
    await world.services.store.close();
  });

  const start = async (options: Parameters<typeof setup>[0] = {}): Promise<void> => {
    const project = fakeProject();
    const home = mkdtempSync(join(tmpdir(), 'record-'));
    world = await setup({
      cli: project.mlc.cli,
      push: project.push,
      malachite: fakeMalachite().client,
      shell: new Shell({ env: { PATH: '/usr/bin:/bin', HOME: home }, profilePath: join(home, 'bash_profile') }),
      allowed: [[BOB, 'admin']],
      ...options,
    });
  };
  const from = (user: ApiUser) => ({ user, guildId: world.guild.id, channel: world.general });
  const slash = (user: ApiUser, name: string, options: Record<string, string>): Promise<DispatchResult> =>
    world.bot.slash({ name, options, ...from(user) });
  const press = (user: ApiUser, customId: string): Promise<DispatchResult> =>
    world.bot.clickButton(customId, { ...from(user), allowSyntheticSource: true });
  /** Has the model ask for a call, and presses Run or Cancel. */
  const viaModel = async (
    name: string,
    args: Record<string, unknown>,
    button: 'confirm' | 'cancel' = 'confirm',
  ): Promise<void> => {
    world.model.state.turns = [[{ name, args }]];
    await world.post('do it', { author: OWNER, mention: true });
    await press(OWNER, readCard(world.sent().at(-1))[button]);
  };
  /** The record without what was allowed to make the test, oldest first. */
  const recorded = async (): Promise<string[][]> =>
    (await world.services.audit.latest(100))
      .filter(({ action }) => !action.startsWith('access-'))
      .reverse()
      .map(({ actorId, action, subject, detail }) => [actorId, action, subject, detail]);

  test('has the commands of the shell, of mlc and of every other tool that was confirmed', async () => {
    await start();

    await viaModel('bash', { command: `echo ${KEY}` });
    await viaModel('mlc', { args: ['agent', 'stop', 'kid-1'] });
    await viaModel('post_message', { text: 'go on' });
    await slash(OWNER, 'mlc', { command: 'mlc agent status' });

    expect(await recorded()).toEqual([
      [OWNER.id, 'ran', 'bash', 'echo [secret]'],
      [OWNER.id, 'ran', 'mlc', 'mlc agent stop kid-1'],
      [OWNER.id, 'ran', 'post_message', '{"text":"go on"}'],
      [OWNER.id, 'ran', 'mlc', 'mlc agent status'],
    ]);
  });

  test('has started agents by name, with who started them, and pushes', async () => {
    await start();

    await press(BOB, readCard((await slash(BOB, 'spawn', { task: 'fix the bug' })).messages[0]).confirm);
    await viaModel('spawn_agent', { task: 'write the docs' });
    const push = await slash(OWNER, 'push', { project: 'demo', branch: 'main' });
    await press(OWNER, readCard(push.edits.at(-1)).confirm);

    expect(await recorded()).toEqual([
      [BOB.id, 'started', 'kid-1', 'fix the bug'],
      [OWNER.id, 'started', expect.stringMatching(/^kid-\d$/), '{"task":"write the docs"}'],
      [OWNER.id, 'pushed', 'demo', expect.stringMatching(/^git push --no-follow-tags origin \w+:refs\/heads\/main$/)],
    ]);
  });

  test('has nothing of what was refused, cancelled or only looked at', async () => {
    await start();

    await viaModel('bash', { command: 'ls' }, 'cancel');
    world.model.state.turns = [[{ name: 'list_channels' }, { name: 'mlc', args: { args: ['status'] } }]];
    await world.post('look', { author: OWNER, mention: true });
    await slash(BOB, 'mlc', { command: 'status' });
    await slash(OWNER, 'mlc', { command: 'keys ls' });

    expect(await recorded()).toEqual([]);
  });

  test('has a call that failed', async () => {
    await start();
    const run = vi.spyOn(Shell.prototype, 'run').mockRejectedValue(new Error('the connection broke'));

    await viaModel('bash', { command: 'true' });

    expect(run).toHaveBeenCalledTimes(1);
    expect(await recorded()).toEqual([[OWNER.id, 'ran', 'bash', 'true']]);
    run.mockRestore();
  });

  /** Starts with the general channel being that of an agent, as /spawned leaves it. */
  const startWithAgentChannel = async (): Promise<void> => {
    const databasePath = join(mkdtempSync(join(tmpdir(), 'record-')), 'bot.db');
    await start({ databasePath });
    const database = await openDatabase(databasePath);
    const channel = { channelId: world.general.id, guildId: world.guild.id, agentName: 'builder' };
    await new AgentChannelStore(database).save({ ...channel, lastMessageId: null });
    await new SpawnLog(database).add('builder', 1);
    await database.close();
  };

  test('has what somebody wrote to an agent in its channel', async () => {
    await startWithAgentChannel();

    await world.post('build it', { author: BOB });

    expect(await recorded()).toEqual([[BOB.id, 'ran', 'ask_child', '@builder: build it']]);
  });

  test('blanks out the keys of the bot, also those that do not look like one', async () => {
    await start({ secrets: ['the-discord-token'] });

    await viaModel('bash', { command: 'echo the-discord-token' });

    expect(await recorded()).toEqual([[OWNER.id, 'ran', 'bash', 'echo [secret]']]);
  });

  describe('is written before anything is done, because a command can end the bot', () => {
    /** Does something while the record is held back, and finds that it is done only once that is written. */
    const waitsForRecord = async (deed: ReturnType<typeof vi.fn>, act: () => Promise<unknown>): Promise<void> => {
      const { promise: held, resolve: release } = Promise.withResolvers<void>();
      const record = vi.spyOn(world.services.audit, 'record').mockReturnValue(held);
      const acting = act();
      // Programs are started on the way there, which takes its time while the machine is busy.
      await vi.waitFor(() => expect(record).toHaveBeenCalledTimes(1), PATIENCE_MS);
      expect(deed).not.toHaveBeenCalled();
      release();
      await acting;
      expect(deed).toHaveBeenCalledTimes(1);
      deed.mockRestore();
    };
    const DONE = { text: 'Done.', isError: false };

    test('a confirmed call', async () => {
      await start();
      const run = vi.spyOn(Shell.prototype, 'run').mockResolvedValue(DONE);
      await waitsForRecord(run, () => viaModel('bash', { command: 'true' }));
    });

    test('a push', async () => {
      await start();
      const { confirm } = readCard((await slash(OWNER, 'push', { project: 'demo', branch: 'main' })).edits.at(-1));
      const push = vi.spyOn(GitPush.prototype, 'push').mockResolvedValue(DONE);
      await waitsForRecord(push, () => press(OWNER, confirm));
    });

    test('a typed command', async () => {
      await start();
      const run = vi.spyOn(MlcCli.prototype, 'run').mockResolvedValue(DONE);
      await waitsForRecord(run, () => slash(OWNER, 'mlc', { command: 'mlc agent status' }));
    });

    test('a message to an agent', async () => {
      await startWithAgentChannel();
      const ask = vi.spyOn(Malachite.prototype, 'ask').mockResolvedValue();
      await waitsForRecord(ask, () => world.post('build it', { author: BOB }));
    });

    test('an answered approval', async () => {
      const agent = fakeAgent({ ending: 'timeout', events: [permission('requested', 'pending')], requests: [request('p1')] });
      await start({ replyAgent: agent.options });
      await world.post('run the tests', { author: OWNER, mention: true });
      const answered = (): number => agent.perms().filter(([, what]) => what === 'allow').length;
      const { promise: held, resolve: release } = Promise.withResolvers<void>();
      const record = vi.spyOn(world.services.audit, 'record').mockReturnValue(held);

      const pressed = press(OWNER, 'approval:allow:p1');
      await vi.waitFor(() => expect(record).toHaveBeenCalledTimes(1), PATIENCE_MS);
      // Longer than the stand-in takes to start, so that an answer that did not wait would be seen.
      await setTimeout(300);
      expect(answered()).toBe(0);
      release();
      await pressed;

      expect(answered()).toBe(1);
    });
  });

  test.each([
    ['allow', 'approved'],
    ['deny', 'denied'],
  ])('has an approval that was answered with %s', async (button, action) => {
    const agent = fakeAgent({ ending: 'timeout', events: [permission('requested', 'pending')], requests: [request('p1')] });
    await start({ replyAgent: agent.options });
    await world.post('run the tests', { author: OWNER, mention: true });

    await press(BOB, `approval:${button}:p1`);
    expect(await recorded()).toEqual([]);
    await press(OWNER, `approval:${button}:p1`);
    await press(OWNER, `approval:${button}:p1`);

    expect(await recorded()).toEqual([[OWNER.id, action, 'run a command', 'npm test']]);
  });

  test('that cannot be written is logged, and what was asked for is done and shown', async () => {
    const databasePath = join(mkdtempSync(join(tmpdir(), 'record-')), 'bot.db');
    await start({ databasePath });
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
    const database = await openDatabase(databasePath);
    await database.run((db: Prisma.TransactionClient) => db.$executeRawUnsafe('DROP TABLE audit_events'));
    await database.close();

    const { edits } = await slash(OWNER, 'mlc', { command: 'agent status' });
    const allowed = await world.bot.slash({ name: 'access', subcommand: 'remove', options: { who: BOB }, ...from(OWNER) });

    expect(edits.at(-1)?.content).toContain('mlc agent status');
    expect(allowed.content).toContain('may no longer use the bot.');
    expect(world.services.access.levelOf(BOB.id)).toBeUndefined();
    expect(logged.mock.calls.map(([message]) => String(message))).toEqual([
      expect.stringContaining('Could not record'),
      expect.stringContaining('Could not record'),
    ]);
  });

  test('loses what is older than a year when the bot starts', async () => {
    const databasePath = join(mkdtempSync(join(tmpdir(), 'record-')), 'bot.db');
    const now = Date.UTC(2026, 11, 26);
    const database = await openDatabase(databasePath);
    await database.run(async (db: Prisma.TransactionClient): Promise<void> => {
      for (const at of [now - 366 * 86_400_000, now - 364 * 86_400_000]) {
        await addAuditEvent(db, { at, actorId: OWNER.id, action: 'ran', subject: String(at), detail: '' });
      }
    });
    await database.close();

    await start({ databasePath, now: () => now });

    expect((await recorded()).map(([, , subject]) => subject)).toEqual([String(now - 364 * 86_400_000)]);
  });
});
