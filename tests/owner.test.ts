import { apiUser, type DispatchResult } from '@slipher/testing';
import { existsSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { PUSH_DEFINITION, PUSH_TOOL } from '../src/malachite/push';
import { ALICE, OWNER, setup, type Source, type TestWorld } from './fakeDiscord';
import { fakeCli, type FakeCli } from './fakeCli';
import { fakeMalachite, type FakeMalachite } from './fakeMalachite';
import { fakeProject } from './fakeProject';

type ApiUser = ReturnType<typeof apiUser>;

const REFUSED = 'Only the owner of this bot';

describe('a bot whose host names no owner', () => {
  let cli: FakeCli;
  let malachite: FakeMalachite;
  let world: TestWorld;
  beforeEach(async () => {
    const project = fakeProject();
    cli = project.mlc;
    malachite = fakeMalachite();
    world = await setup({ ownerId: undefined, cli: cli.cli, push: project.push, malachite: malachite.client });
  });
  afterEach(async () => {
    await world.bot.close();
    await world.services.store.close();
  });

  const from = (user: ApiUser): Source => ({ user, guildId: world.guild.id, channel: world.general });
  const slash = (user: ApiUser, name: string, options: Record<string, string>): Promise<DispatchResult> =>
    world.bot.slash({ name, options, ...from(user) });

  test.each([OWNER, ALICE])('answers $username nothing, since nobody can be allowed', async (user) => {
    const commands: [string, Record<string, string>][] = [
      ['ask', { question: 'what is new?' }],
      ['mlc', { command: 'agent status' }],
      ['spawn', { task: 'do anything' }],
      ['agents', {}],
      ['push', { project: 'demo' }],
    ];
    for (const [name, options] of commands) {
      const result = await slash(user, name, options);
      expect(result.content, name).toBeUndefined();
      expect(result.deferred, name).toBe(false);
    }
    const soul = await world.bot.slash({ name: 'soul', subcommand: 'edit', ...from(user) });
    await world.post('what are the agents doing?', { author: user, mention: true });

    expect(soul.modal).toBeUndefined();
    expect(soul.content).toBeUndefined();
    expect(world.sent()).toEqual([]);
    expect(world.model.requests).toEqual([]);
    expect(existsSync(world.soulFiles.path)).toBe(false);
    expect(cli.runs()).toEqual([]);
    expect(malachite.entries()).toEqual([]);
  });

  test('takes nobody for the owner, not even an empty user id', async () => {
    const { gate, access } = world.services;

    for (const userId of ['', 'undefined', OWNER.id]) {
      expect(access.levelOf(userId)).toBeUndefined();
      expect(gate.isOwner(userId)).toBe(false);
      await expect(gate.typed(userId, 'status')).rejects.toThrow(REFUSED);
      expect(() => gate.pushTool(userId)).toThrow('Only the owner');
    }
    expect(cli.runs()).toEqual([]);
  });
});

describe('the push tool', () => {
  test('is offered to the owner of a bot that can push', async () => {
    const project = fakeProject();
    const world = await setup({ cli: project.mlc.cli, push: project.push });

    await world.post('hello', { author: OWNER, mention: true });

    expect(world.services.gate.pushTool(OWNER.id)).toBe(PUSH_DEFINITION);
    expect(world.model.requests[0]?.options?.tools?.map((tool: { name: string }): string => tool.name)).toContain(
      PUSH_TOOL,
    );
    await world.bot.close();
    await world.services.store.close();
  });

  test('is not there without a command line', async () => {
    const world = await setup({ cli: fakeCli().cli });

    expect(world.services.gate.pushTool(OWNER.id)).toBeUndefined();
    await world.bot.close();
    await world.services.store.close();
  });
});
