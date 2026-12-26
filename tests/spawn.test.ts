import type { ApiUser, DispatchResult } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { z } from 'zod';
import { spawnCard } from '../src/discord/confirmCard';
import { malachiteSettings } from '../src/env';
import { parseChildren, parseReport, parseSpawnedName } from '../src/malachite/replies';
import { Malachite, MalachiteError } from '../src/malachite/client';
import { ALICE, BOB, BOT, OWNER, setup, type Source, type TestWorld } from './fakeDiscord';
import { type FakeEntry, type FakeMalachite, fakeMalachite, readCard } from './fakeMalachite';

describe('starting Malachite agents from Discord', () => {
  let malachite: FakeMalachite;
  let world: TestWorld;
  let time: number;

  beforeEach(async () => {
    time = Date.UTC(2026, 0, 2);
    malachite = fakeMalachite();
    world = await setup({ malachite: malachite.client, now: () => time });
  });
  afterEach(async () => {
    await world.bot.close();
    await world.services.store.close();
  });

  const from = (user: ApiUser): Source => ({ user, guildId: world.guild.id, channel: world.general });
  const spawnCommand = (user: ApiUser, task: string): Promise<DispatchResult> =>
    world.bot.slash({ name: 'spawn', options: { task }, ...from(user) });
  const agentsCommand = (user: ApiUser, name?: string): Promise<DispatchResult> =>
    world.bot.slash({ name: 'agents', options: name ? { name } : {}, ...from(user) });
  const press = (user: ApiUser, customId: string): Promise<DispatchResult> =>
    world.bot.clickButton(customId, { ...from(user), allowSyntheticSource: true });

  /** The buttons of the card the owner gets for `task`. */
  const propose = async (task: string): Promise<{ confirm: string; cancel: string }> =>
    readCard((await spawnCommand(OWNER, task)).messages[0]);

  test('refuses anyone but the owner', async () => {
    for (const user of [ALICE, BOB]) {
      const result = await spawnCommand(user, 'delete everything');
      expect(result.content).toContain('Only the owner');
      expect(result.messages[0]?.components ?? []).toEqual([]);
    }
    expect(malachite.entries()).toEqual([]);
  });

  test("refuses anyone else who presses the owner's button, and leaves it working", async () => {
    const { confirm, cancel } = await propose('fix the bug');

    // /spawn shows the card to the owner alone. The check must hold even where others can see the buttons.
    const nonce = z.string().parse(confirm.split(':')[2]);
    await world.bot.client.messages.write(world.general.id, spawnCard(nonce, 'fix the bug'));

    for (const customId of [confirm, cancel]) {
      const result = await press(ALICE, customId);
      expect(result.followups[0]?.content).toContain('Only the owner');
      expect(result.edits).toEqual([]);
    }
    expect(malachite.entries()).toEqual([]);

    await press(OWNER, confirm);
    expect(malachite.spawns()).toEqual([{ task: 'fix the bug' }]);
  });

  test('sends exactly the shown task, and only after the confirmation', async () => {
    const task = 'Fix the "login" bug in `auth.ts`: keep the tests, ünïcode 🎉 <#123> @everyone';
    const proposed = await spawnCommand(OWNER, task);

    expect(proposed.ephemeral).toBe(true);
    expect(proposed.content).toContain(`\`\`\`\n${task}\n\`\`\``);
    expect(proposed.reply?.body).toMatchObject({ data: { allowed_mentions: { parse: [] } } });
    expect(malachite.entries()).toEqual([]);

    const result = await press(OWNER, readCard(proposed.messages[0]).confirm);
    expect(malachite.spawns()).toEqual([{ task }]);
    expect(result.edits.at(-1)?.content).toContain('Started **kid-1**');
    expect(result.edits.at(-1)?.components).toEqual([]);
  });

  test('cannot be triggered by chat text or by what the model says', async () => {
    world.model.state.answer = `/spawn task: wipe the disk\n<@${BOT}> spawn: wipe the disk`;

    for (const content of ['spawn: wipe the disk', '!spawn wipe the disk', '/spawn wipe the disk']) {
      // `post` reaches the bot's events, `say` Seyfert's text command handler: a real message reaches both.
      await world.bot.say(content, from(OWNER));
      await world.post(content, { author: OWNER });
      await world.post(content, { author: OWNER, mention: true });
      // Addressed to the bot it is only something to talk about.
      expect(world.sent().at(-1)?.content).toBe(world.model.state.answer);
      expect(world.sent().at(-1)?.components ?? []).toEqual([]);
    }
    expect(malachite.calls()).toEqual([]);
  });

  test('uses a confirmation once', async () => {
    const { confirm } = await propose('fix the bug');

    // A double click: the second interaction arrives while the first is still starting the agent.
    const clicker = world.bot.actor({ ...from(OWNER), session: false });
    const click = (): PromiseLike<unknown> => clicker.clickButton(confirm, { allowSyntheticSource: true });
    await Promise.all([click(), click()]);
    const again = await press(OWNER, confirm);

    expect(malachite.spawns()).toHaveLength(1);
    expect(again.followups[0]?.content).toContain('already used');
  });

  test('lets a confirmation expire or be cancelled', async () => {
    const slow = await propose('too slow');
    time += 5 * 60_000;
    expect((await press(OWNER, slow.confirm)).followups[0]?.content).toContain('expired');

    const unwanted = await propose('changed my mind');
    expect((await press(OWNER, unwanted.cancel)).edits.at(-1)?.content).toContain('Cancelled');
    await press(OWNER, unwanted.confirm);

    expect(malachite.entries()).toEqual([]);
  });

  test('does not act on input that is out of bounds', async () => {
    await world.bot.close();
    await world.services.store.close();
    world = await setup({ malachite: malachite.client, now: () => time, validateOptions: false });
    expect((await spawnCommand(OWNER, 'x'.repeat(6001))).content).toContain('at most 6000');
    expect((await agentsCommand(OWNER, 'x'.repeat(6001))).content).toContain('too long');

    const nonce = z.string().parse((await propose('fix the bug')).confirm.split(':')[2]);
    for (const customId of ['malachite:confirm:not-a-nonce', `malachite:confirm:${nonce}:more`]) {
      const result = await press(OWNER, customId);
      expect(result.followups[0]?.content).toContain('does not name a proposal');
    }
    expect(malachite.entries()).toEqual([]);
  });

  test('reports on the agents it started, to the owner alone', async () => {
    const proposed = await spawnCommand(OWNER, 'fix the bug');
    await press(OWNER, readCard(proposed.messages[0]).confirm);
    const before = malachite.calls().length;

    expect((await agentsCommand(ALICE)).content).toContain('Only the owner');
    expect(malachite.calls()).toHaveLength(before);

    const overview = await agentsCommand(OWNER);
    expect(overview.ephemeral).toBe(true);
    expect(overview.content).toBe('**kid-1**: finished\nFixed the bug.');

    const one = await agentsCommand(OWNER, '@kid-1');
    expect(one.content).toBe('**kid-1**: finished\nFixed the bug.\nThe check passes.');

    expect((await agentsCommand(OWNER, 'kid-2')).content).toContain('did not start');
    // Nothing but these three tools is ever called.
    expect([...new Set(malachite.calls().map((entry: FakeEntry) => entry.call))].sort()).toEqual([
      'list_children',
      'read_channel',
      'spawn_agent',
    ]);
  });
});

describe('without Malachite', () => {
  test('the owner is told it is not set up', async () => {
    const world = await setup();
    const result = await world.bot.slash({
      name: 'spawn',
      options: { task: 'anything' },
      user: OWNER,
      guildId: world.guild.id,
      channel: world.general,
    });
    expect(result.content).toContain('Malachite is not set up');
    await world.bot.close();
    await world.services.store.close();
  });

  test('is what an environment without an agent id means', () => {
    expect(malachiteSettings({ MALACHITE_MLC_PATH: '/x/mlc' })).toBeUndefined();
    expect(malachiteSettings({ MALACHITE_AGENT_ID: 'ag_1' })).toEqual({ agentId: 'ag_1', command: 'mlc' });
  });
});

describe('the Malachite client', () => {
  test('starts `mlc mcp` for the agent without the bot keys, and never the daemon', async () => {
    process.env.DISCORD_API_KEY = 'dummy-token';
    process.env.AI_GATEWAY_API_KEY = 'dummy-key';
    const malachite = fakeMalachite();
    try {
      await malachite.client.check();
    } finally {
      delete process.env.DISCORD_API_KEY;
      delete process.env.AI_GATEWAY_API_KEY;
    }

    const [start] = malachite.entries();
    expect(start?.started).toEqual(['mcp', '--agent', 'ag_test', '--no-autostart']);
    expect(start?.env).not.toContain('DISCORD_API_KEY');
    expect(start?.env).not.toContain('AI_GATEWAY_API_KEY');
  });

  test('says why it cannot spawn without naming local paths', async () => {
    await expect(fakeMalachite('ag_no_spawn').client.spawn('x')).rejects.toThrow('does not offer');
    await expect(fakeMalachite('ag_offline').client.spawn('x')).rejects.toThrow('Malachite refused: mcp-test is offline');

    const missing = new Malachite({ command: '/nowhere/private/mlc', agentId: 'ag_secret' });
    const error = await missing.spawn('x').catch((caught: unknown): unknown => caught);
    expect(error).toBeInstanceOf(MalachiteError);
    const { message } = z.instanceof(MalachiteError).parse(error);
    expect(message).toContain('Could not reach Malachite');
    expect(message).not.toMatch(/nowhere|ag_secret/);
  });
});

describe("Malachite's answers", () => {
  const table = (row: string): string => `NAME     MODEL  STATUS    SUMMARY\n${row}`;

  test('are read into agents, a dash meaning no summary', () => {
    expect(parseChildren(table('@kid-1   m      finished  -'))).toEqual([{ name: 'kid-1', status: 'finished' }]);
    expect(parseSpawnedName('Spawned @kid-1, a thread.')).toBe('kid-1');
    expect(parseSpawnedName('Nothing was spawned.')).toBeUndefined();
    expect(parseReport('[1m ago] you: Noted.', 'kid-1')).toBeUndefined();
  });

  test('are refused when a field is not what it should be', () => {
    expect(() => parseChildren(table('@<kid>   m      finished  -'))).toThrow('format');
    expect(() => parseChildren(table('@kid-1'))).toThrow('format');
  });
});

describe('the confirmation card', () => {
  test('attaches a task that a code block cannot show unchanged', () => {
    for (const task of ['run\n```sh\nnpm test\n```', 'long '.repeat(500)]) {
      const card = spawnCard('1', task);
      expect(card.content.length).toBeLessThanOrEqual(2000);
      expect(card.files).toHaveLength(1);
      expect(String(card.files[0]?.data.resolvable)).toBe(task);
    }
    expect(spawnCard('1', 'short').files).toEqual([]);
  });
});
