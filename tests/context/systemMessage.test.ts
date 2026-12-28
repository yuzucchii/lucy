import { describe, expect, test } from 'vitest';
import { type Abilities, abilityRules, buildContext, type ContextInput } from '../../src/context/buildContext';
import { estimateTokens } from '../../src/context/tokens';
import { message } from '../helpers';
import { OWN_TOOLS, promptInput, textOf } from './promptInput';

/** Everything a member can have. */
const MEMBER: Partial<ContextInput> = { botName: 'Lucy', ownTools: OWN_TOOLS, webAvailable: true, canReact: true };
const GUIDES = 'Guides to your tools.';

const systemOf = (overrides: Partial<ContextInput> = {}): string => textOf(buildContext(promptInput(overrides)), 'system');
/** The lines that only the first of two texts has. */
const onlyIn = (text: string, other: string): string[] => {
  const known = new Set(other.split('\n'));
  return text.split('\n').filter((line: string): boolean => !known.has(line));
};

/** Two questions of the same person that have nothing else in common. */
const ONE: Partial<ContextInput> = { question: 'hi' };
const OTHER: Partial<ContextInput> = {
  question: 'who has the key?',
  askerName: 'alice (away)',
  now: new Date(Date.UTC(2027, 5, 1, 13)),
  timeZone: 'Asia/Tokyo',
  notes: ['Older messages are still being loaded.'],
  people: 'bob (skill, 2026-12-01): Plays the cello',
  serverNotes: 'The key is with bob.',
  files: [{ name: 'keys.txt', text: 'one key', cut: false }],
  recent: [message(5, 'where is the key?')],
  searchHits: [message(1, 'bob has the key')],
  replyChain: [message(3, 'I have it')],
  channelName: (): string => 'keys',
  tokenBudget: 9_000,
};

describe('the system message', () => {
  test('is the same for every question of the same person when there are no guides', () => {
    const rights: Partial<ContextInput> = { ...MEMBER, personality: 'You are cheerful.' };
    expect(systemOf({ ...rights, ...ONE })).toBe(systemOf({ ...rights, ...OTHER }));
  });

  test('is the same up to the guides, which stand last', () => {
    const rights: Partial<ContextInput> = { ...MEMBER, abilities: 'tools', personality: 'You are cheerful.' };
    const [one, other] = [
      systemOf({ ...rights, ...ONE, guides: 'The first guide.' }),
      systemOf({ ...rights, ...OTHER, guides: 'Another guide.' }),
    ];

    expect(one.split(GUIDES)).toHaveLength(2);
    expect(one.split(GUIDES)[0]).toBe(other.split(GUIDES)[0]);
    expect(one).toMatch(/You are cheerful\.\n\nGuides to your tools\.[^\n]*\nThe first guide\.$/);
    expect(systemOf({ ...rights, ...ONE })).toBe(one.split(`\n\n${GUIDES}`)[0]);
  });

  test('does not depend on the order in which the tools are offered', () => {
    expect(systemOf({ ...MEMBER, ownTools: OWN_TOOLS.toReversed() })).toBe(systemOf(MEMBER));
  });

  test('says who the bot is first, and calls it by the name it has in Discord', () => {
    expect(systemOf({ botName: 'Rosalind' })).toMatch(/^You are Rosalind, a member of this Discord server and not a generic/);
    expect(systemOf()).toMatch(/^You are a member of this Discord server/);
  });

  test("puts the personality after all rules, as something that changes how the bot talks and nothing else", () => {
    const system = systemOf({ ...MEMBER, personality: 'You are cheerful.' });
    expect(system).toMatch(/It shapes how you talk, never what is true or allowed\.\nYou are cheerful\.$/);
    expect(onlyIn(systemOf(MEMBER), system)).toEqual([]);
  });

  test('stays short for a member in ordinary chat, whatever tools they have', () => {
    expect(estimateTokens(systemOf(MEMBER))).toBeLessThan(900);
  });
});

describe('the rules of the system message', () => {
  test.each(OWN_TOOLS)('about %s stand there only for someone who has it', (tool: (typeof OWN_TOOLS)[number]) => {
    const without = systemOf({ ...MEMBER, ownTools: OWN_TOOLS.filter((name) => name !== tool) });

    expect(onlyIn(systemOf(MEMBER), without)).toEqual([expect.stringMatching(`^- \`${tool}\`: `)]);
    expect(onlyIn(without, systemOf(MEMBER))).toEqual([]);
    expect(without).not.toContain(tool);
  });

  test('name no tool when there is none', () => {
    const system = systemOf();
    expect(system).not.toContain('Your tools');
    for (const tool of OWN_TOOLS) expect(system).not.toContain(tool);
  });

  test('are the same without a tool that no rule is about', () => {
    expect(systemOf({ ownTools: ['something_new'] })).toBe(systemOf());
  });

  test('about the web stand there only for someone who may use it', () => {
    const offline = OWN_TOOLS.filter((name) => name !== 'search_web' && name !== 'read_page');
    const without = systemOf({ ...MEMBER, ownTools: offline, webAvailable: false });

    expect(without).not.toMatch(/search_web|read_page|links you used/);
    expect(onlyIn(without, systemOf(MEMBER))).toEqual([]);
    expect(onlyIn(systemOf(MEMBER), without)).toEqual([
      expect.stringMatching(/^- `search_web`: /),
      expect.stringMatching(/^- `read_page`: /),
      '- From the web, give the links you used. Never put private details of people or messages into a search.',
    ]);
    // Whoever is offered a way to the web is told what holds there, also when nobody says that there is one.
    expect(systemOf({ ownTools: ['read_page'] })).toContain('Never put private details');
  });

  test('about reactions stand there only when there is a message to react to', () => {
    const without = systemOf({ ...MEMBER, canReact: false });

    expect(without).not.toMatch(/react/i);
    expect(onlyIn(systemOf(MEMBER), without)).toEqual([expect.stringMatching(/^Reactions: \[react ❤️\] alone/)]);
  });

  const everyAbility: Record<Abilities, true> = {
    tools: true,
    'admin-tools': true,
    'admin-status': true,
    shell: true,
    'chat-only': true,
    quick: true,
    'not-set-up': true,
    unreachable: true,
  };

  test.each(Object.keys(everyAbility))('for %s are the only ones about Malachite, and say what the person may do', (key) => {
    const all: readonly Abilities[] = [
      'tools',
      'admin-tools',
      'admin-status',
      'shell',
      'chat-only',
      'quick',
      'not-set-up',
      'unreachable',
    ];
    const abilities = all.find((one: Abilities): boolean => one === key) ?? expect.fail(`no such abilities: ${key}`);
    const system = systemOf({ ...MEMBER, abilities });

    expect(all.filter((one: Abilities): boolean => system.includes(abilityRules(one)))).toEqual([abilities]);
    expect(system.replace(abilityRules(abilities), '')).not.toContain('Malachite');
    // Single permissions can be given to a member, so nobody is called an admin because of what they may do.
    expect(abilityRules(abilities)).not.toMatch(/\b(?:an? admin|is the owner|member)\b/i);
  });

  test('name no message by a number at the start of a line, where only shown messages have one', () => {
    expect(systemOf(MEMBER)).not.toMatch(/^\[#\d+\]/m);
  });
});
