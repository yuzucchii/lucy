import type { ApiUser } from '@slipher/testing';
import { resolve } from 'node:path';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';
import { z } from 'zod';
import { LIMITS, SKILLS_FOLDER } from '../src/config';
import { estimateTokens } from '../src/context/tokens';
import { adminVerdict } from '../src/malachite/adminPolicy';
import { classifyCommand } from '../src/malachite/cliPolicy';
import { cliTool, readCliArguments } from '../src/malachite/cliTool';
import { PUSH_DEFINITION } from '../src/malachite/push';
import { shellDefinition } from '../src/malachite/shell';
import { loadSkills, parseSkill, selectSkills, type Skill, type SkillRequest } from '../src/skills';
import { ALICE, BOB, OWNER, setup, type TestWorld } from './fakeDiscord';
import { type FakeMalachite, fakeMalachite, readCard } from './fakeMalachite';

const FOLDER = resolve(__dirname, '..', SKILLS_FOLDER);

/** The arguments Malachite's tools take, from `crates/mlc-agent/src/tools.rs` and `tools/spawn.rs`. */
const MCP_ARGUMENTS: Readonly<Record<string, { takes: readonly string[]; needs: readonly string[] }>> = {
  post_message: { takes: ['channel', 'thread', 'text'], needs: ['text'] },
  read_channel: { takes: ['channel', 'thread', 'limit', 'ids'], needs: [] },
  list_channels: { takes: [], needs: [] },
  spawn_agent: {
    takes: ['task', 'name', 'model', 'effort', 'guardrails', 'memory', 'files', 'save_as', 'variants', 'wait', 'remove_background'],
    needs: ['task'],
  },
  ask_child: {
    takes: ['agent', 'text', 'files', 'save_as', 'variants', 'wait', 'timeout_s', 'remove_background'],
    needs: ['agent', 'text'],
  },
  list_children: { takes: [], needs: [] },
  fire_child: { takes: ['agent', 'reason'], needs: ['agent', 'reason'] },
  search_symbols: { takes: ['query', 'limit'], needs: ['query'] },
  grep: { takes: ['pattern', 'limit'], needs: ['pattern'] },
  repo_map: { takes: ['focus', 'budget_tokens'], needs: [] },
  outline: { takes: ['path'], needs: ['path'] },
  memory_search: { takes: ['query', 'queries', 'limit', 'current'], needs: [] },
};

/** The schema of a tool the bot itself defines. */
const ownSchema = z.object({ properties: z.record(z.string(), z.unknown()), required: z.array(z.string()) });

function argumentsOf(tool: string): { takes: readonly string[]; needs: readonly string[] } | undefined {
  const shell = shellDefinition({ cli: true, malachite: true });
  const own = [cliTool(''), PUSH_DEFINITION, shell].find((definition) => definition.name === tool);
  if (!own) return MCP_ARGUMENTS[tool];
  const { properties, required } = ownSchema.parse(own.inputSchema);
  return { takes: Object.keys(properties), needs: required };
}

/** A worked example of a skill: a line that is a tool's name and the JSON of its arguments. */
interface Example {
  tool: string;
  args: Record<string, unknown>;
}

const examplesOf = ({ text }: Skill): Example[] =>
  [...text.matchAll(/^ *([a-z_]+) (\{.*\})$/gm)].map(([, tool = '', json = '']: RegExpExecArray): Example => ({
    tool,
    args: z.record(z.string(), z.unknown()).parse(JSON.parse(json)),
  }));

let skills: Skill[];
beforeAll(async () => {
  skills = await loadSkills(FOLDER);
});

/** The tools an owner is given, with Malachite, its command line and a push at hand. */
const OWNER_TOOLS = ['mlc', 'bash', 'git_push', 'vcs_status', 'vcs_diff', 'memory_get', ...Object.keys(MCP_ARGUMENTS)];
const ADMIN_TOOLS = ['mlc', 'list_channels', 'list_children', 'workflow_status', 'spawn_agent', 'post_message'];

const chosen = (request: Partial<SkillRequest>, budget: number = LIMITS.skillTokens): string[] =>
  selectSkills(skills, { level: 'owner', tools: OWNER_TOOLS, text: '', ...request }, budget).map(
    (skill: Skill): string => skill.name,
  );

describe('the skill files', () => {
  test('show only calls that the tools take', () => {
    for (const skill of skills) {
      for (const { tool, args } of examplesOf(skill)) {
        const where = `${skill.name}: ${tool} ${JSON.stringify(args)}`;
        const schema = argumentsOf(tool);
        expect(skill.tools, where).toContain(tool);
        expect(schema, where).toBeDefined();
        expect(schema?.takes, where).toEqual(expect.arrayContaining(Object.keys(args)));
        expect(Object.keys(args), where).toEqual(expect.arrayContaining([...(schema?.needs ?? [])]));
        if (tool === 'mlc') expect(readCliArguments(z.record(z.string(), z.json()).parse(args)), where).toBeDefined();
      }
    }
    expect(skills.flatMap(examplesOf).length).toBeGreaterThan(30);
  });

  test("show the owner no command that is never run, and an admin nothing that is not theirs", () => {
    for (const skill of skills) {
      for (const { tool, args } of examplesOf(skill)) {
        const read = z.record(z.string(), z.json()).parse(args);
        const words = readCliArguments(read);
        const verdict =
          skill.level === 'admin'
            ? adminVerdict({ tool, args: read })
            : words && tool === 'mlc'
              ? classifyCommand(words)
              : undefined;
        expect(verdict?.kind, `${skill.name}: ${tool} ${JSON.stringify(args)}`).not.toBe('refused');
      }
    }
  });

  test('have basics for each level that always fit the budget', () => {
    for (const level of ['owner', 'admin'] as const) {
      const basics = skills.filter((skill: Skill): boolean => skill.level === level && !skill.keywords.length);
      expect(basics).not.toHaveLength(0);
      // Those of a level's basics whose tools are offered are all loaded, so they must fit together.
      const tokens = basics.reduce((total: number, skill: Skill): number => total + estimateTokens(skill.text), 0);
      expect(tokens).toBeLessThanOrEqual(LIMITS.skillTokens);
    }
  });

  test('are refused when their header is missing or wrong', () => {
    expect(() => parseSkill('bare', 'Just text.')).toThrow('"bare" has no header');
    expect(() => parseSkill('odd', '---\nfor: everyone\ntools: mlc\n---\nText.')).toThrow('"odd" is wrong');
    expect(() => parseSkill('idle', '---\nfor: owner\ntools:\n---\nText.')).toThrow('"idle" is wrong');
    expect(parseSkill('ok', '---\nfor: admin\ntools: mlc, grep\nkeywords: a, "@"\n---\nText.\n')).toEqual({
      name: 'ok',
      level: 'admin',
      tools: ['mlc', 'grep'],
      keywords: ['a', '@'],
      text: 'Text.',
    });
  });
});

describe('choosing skills', () => {
  test('loads the basics and what the words of the request call for', () => {
    expect(chosen({ text: 'hm' })).toEqual(['owner-basics']);
    expect(chosen({ text: 'post hello in your Malachite room' })).toEqual(['owner-basics', 'owner-messages']);
    expect(chosen({ text: 'publish chatbot to GitHub' })).toEqual(['owner-basics', 'owner-versions']);
    expect(chosen({ text: 'schedule the tests every night' })).toContain('owner-automation');
    expect(chosen({ text: 'grep the code for TODO' })).toContain('owner-code');
    expect(chosen({ text: 'spawn an agent' })).toContain('owner-agents');
  });

  test('leaves reminders to the reminder tool, which is no timetable of Malachite', () => {
    expect(chosen({ text: 'remind me tomorrow to call home' })).toEqual(['owner-basics']);
    // A word such as "every" can still call for the guide to timetables, which then sends reminders elsewhere.
    expect(chosen({ text: 'remind me every day to stretch' })).toContain('owner-automation');
    expect(skills.find(({ name }: Skill): boolean => name === 'owner-automation')?.text).toContain(
      'To remind a person of something, use `set_reminder`',
    );
  });

  test('matches a keyword only where a word starts', () => {
    // "tell" and "ask" are keywords; neither starts a word here.
    expect(chosen({ text: 'intelligent basket' })).toEqual(['owner-basics']);
  });

  test('takes no more than the budget, the best match first', () => {
    const everything = skills.flatMap((skill: Skill): readonly string[] => skill.keywords).join(' ');
    const all = selectSkills(skills, { level: 'owner', tools: OWNER_TOOLS, text: everything }, LIMITS.skillTokens);
    expect(all.reduce((sum: number, skill: Skill): number => sum + estimateTokens(skill.text), 0)).toBeLessThanOrEqual(
      LIMITS.skillTokens,
    );
    expect(all[0]?.name).toBe('owner-basics');

    const basics = estimateTokens(skills.find((skill: Skill): boolean => skill.name === 'owner-basics')?.text ?? '');
    expect(chosen({ text: 'post a message' }, basics)).toEqual(['owner-basics']);
  });

  test("gives each level only its own skills, and only about tools it has", () => {
    const text = 'push to github, stop the agent and schedule a check';
    expect(chosen({ level: 'admin', tools: ADMIN_TOOLS, text })).toEqual(['admin-agents', 'admin-basics']);
    // Without the tools that give work, nothing is said of them.
    const status = ADMIN_TOOLS.filter((tool: string): boolean => tool !== 'spawn_agent' && tool !== 'post_message');
    expect(chosen({ level: 'admin', tools: status, text })).toEqual(['admin-basics']);
    expect(chosen({ tools: [], text })).toEqual([]);
    expect(chosen({ tools: ['git_push'], text })).toEqual(['owner-versions']);
  });
});

describe('the skills in the prompt', () => {
  const HEADING = 'Guides to your tools.';
  let world: TestWorld | undefined;
  let malachite: FakeMalachite;

  afterEach(async () => {
    await world?.bot.close();
    await world?.services.store.close();
    world = undefined;
  });

  /** A bot with Malachite, asked one thing by `author`. */
  const asked = async (content: string, author: ApiUser): Promise<{ world: TestWorld; system: string }> => {
    malachite = fakeMalachite();
    world = await setup({ malachite: malachite.client, allowed: [[ALICE, 'member'], [BOB, 'admin']] });
    world.model.state.turns = [[{ name: 'post_message', args: { text: 'hello' } }]];
    await world.post(content, { author, mention: true });
    return { world, system: world.model.requests[0]?.messages[0]?.content ?? '' };
  };

  test('tell the model how to post in its own room, and do not send it to mlc first', async () => {
    const { world, system } = await asked('post "hello" in your Malachite room', OWNER);

    expect(system).toContain(HEADING);
    expect(system).toContain('post_message {"text": "hello"}');
    expect(system).toContain('`mlc cat` only manages projects');
    expect(system).not.toContain('prefer it');
    // The guide takes no confirmation away: the post waits for Run, then goes exactly as asked.
    expect(malachite.calls()).toEqual([]);
    await world.bot.clickButton(readCard(world.sent().at(-1)).confirm, {
      user: OWNER,
      guildId: world.guild.id,
      channel: world.general,
      allowSyntheticSource: true,
    });
    expect(malachite.calls()).toEqual([{ call: 'post_message', arguments: { text: 'hello' } }]);
  });

  test("give an admin the admin's guide alone, and a call of theirs still waits", async () => {
    const { world, system } = await asked('post hello and push to github', BOB);

    expect(system).toContain(HEADING);
    expect(system).toContain('Nothing else in Malachite is open to this person');
    expect(system).not.toContain('git_push');
    expect(system).not.toContain('`mlc cat` only manages projects');
    expect(malachite.calls()).toEqual([]);
    expect(readCard(world.sent().at(-1)).content).toContain('Tool: `post_message`');
  });

  test('are not given to a member', async () => {
    const { system } = await asked('post hello in your room', ALICE);

    expect(system).not.toContain(HEADING);
    expect(malachite.entries()).toEqual([]);
  });
});
