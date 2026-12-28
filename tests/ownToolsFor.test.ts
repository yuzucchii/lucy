import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { z } from 'zod';
import type { Actor } from '../src/access';
import { RefBook } from '../src/context/refBook';
import type { ToolResult } from '../src/malachite/client';
import type { Permission } from '../src/models/accessEntry';
import { type OwnToolSets, ownToolsFor } from '../src/tools/ownToolsFor';
import { THINK_TOOL } from '../src/tools/think';
import { defineTool, type OwnTool } from '../src/tools/tool';
import { ALICE, OWNER, setup, STRANGER, type TestWorld } from './fakeDiscord';

const named = (name: string): OwnTool =>
  defineTool({
    name,
    description: '',
    input: z.object({}),
    status: (): string => name,
    run: (): Promise<string> => Promise.resolve(name),
  });
const ownTools: OwnToolSets = {
  messages: [named('search_messages'), named('read_messages')],
  web: [named('web_search')],
  reminders: [named('set_reminder')],
};

describe('the bot\'s own tools', () => {
  let world: TestWorld;
  beforeEach(async () => {
    world = await setup();
  });
  afterEach(async () => {
    await world.close();
  });

  const namesFor = ({ id }: { id: string }, tools: OwnToolSets = ownTools): string[] => {
    const actor: Actor = { id, roleIds: [] };
    return ownToolsFor({ access: world.services.access, ownTools: tools }, actor).map(({ definition }) => definition.name);
  };
  const withhold = async (...withheld: Permission[]): Promise<void> => {
    await world.services.access.save(OWNER.id, { kind: 'user', id: ALICE.id }, { level: 'member', withheld });
  };

  const ALWAYS = [THINK_TOOL, 'search_messages', 'read_messages'];

  test('are all given to whoever may use them, and to the owner', () => {
    expect(namesFor(ALICE)).toEqual([...ALWAYS, 'web_search', 'set_reminder']);
    expect(namesFor(OWNER)).toEqual([...ALWAYS, 'web_search', 'set_reminder']);
  });

  test('for the web and for reminders take their permission at that moment, each its own', async () => {
    await withhold('web');
    expect(namesFor(ALICE)).toEqual([...ALWAYS, 'set_reminder']);
    await withhold('reminders');
    expect(namesFor(ALICE)).toEqual([...ALWAYS, 'web_search']);
    await withhold('web', 'reminders');
    expect(namesFor(ALICE)).toEqual(ALWAYS);
    await withhold();
    expect(namesFor(ALICE)).toHaveLength(5);
  });

  test('take no permission for someone who has none', () => {
    expect(namesFor(STRANGER)).toEqual(ALWAYS);
  });

  test('that take a permission look again each time they run, and tell the model which one is missing', async () => {
    const alice: Actor = { id: ALICE.id, roleIds: [] };
    const given = ownToolsFor({ access: world.services.access, ownTools }, alice);
    const run = async (name: string): Promise<ToolResult> => {
      const tool = given.find(({ definition }) => definition.name === name) ?? expect.fail(`${name} was not given`);
      return tool.run({}, {
        guildId: world.guild.id,
        channelId: world.general.id,
        asker: { ...alice, name: 'alice' },
        private: false,
        readable: new Set(),
        refs: new RefBook(),
        channelName: (): Promise<string> => Promise.resolve('general'),
        timeZone: 'UTC',
      });
    };
    for (const name of ['web_search', 'set_reminder']) expect(await run(name)).toEqual({ text: name, isError: false });

    await withhold('web', 'reminders');

    const refusals = [world.services.access.refusal(alice, 'web'), world.services.access.refusal(alice, 'reminders')];
    expect(await run('web_search')).toEqual({ text: refusals[0], isError: true });
    expect(await run('set_reminder')).toEqual({ text: refusals[1], isError: true });
    expect(refusals[0]).not.toBe(refusals[1]);
    expect(await run('search_messages')).toEqual({ text: 'search_messages', isError: false });
  });

  test('of a bot are none for the web while that is switched off, and no two have the same name', async () => {
    expect(world.services.ownTools.web).toEqual([]);

    const online = await setup({ webSearch: true });
    const names = namesFor(OWNER, online.services.ownTools);
    expect(names).toContain(THINK_TOOL);
    expect(new Set(names).size).toBe(names.length);
    await online.close();
  });
});
