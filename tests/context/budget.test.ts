import { describe, expect, test } from 'vitest';
import { buildContext, type Context, type ContextInput } from '../../src/context/buildContext';
import { cutEnd, cutMiddle, cutMiddleTo, estimateTokens } from '../../src/context/tokens';
import type { FileText } from '../../src/files/fileReader';
import type { StoredMessage } from '../../src/storage/messageStore';
import { message } from '../helpers';
import { OWN_TOOLS, outlineOf, promptInput, promptTokens, textOf } from './promptInput';

const MEGABYTE = 1_000_000;

const messages = (count: number, from: number, text: (n: number) => string): StoredMessage[] =>
  Array.from({ length: count }, (_: unknown, i: number): StoredMessage => message(from + i, text(from + i)));
const talk = (n: number): string => `message ${n} ${'lorem ipsum dolor '.repeat(8)}end of ${n}`;
const file = (text: string, name: string = 'server.log'): FileText => ({ name, text, cut: false });

/** The lines under a heading, up to the next empty line. */
const under = (context: Context, heading: string): string =>
  textOf(context, 'user').split('\n\n').find((section: string): boolean => section.startsWith(heading)) ?? '';

/** Everything at once: 200 messages, a file of a megabyte and ten replies. */
const crowded = (overrides: Partial<ContextInput> = {}): ContextInput =>
  promptInput({
    question: 'What does the log say about the crash we talked about?',
    ownTools: OWN_TOOLS,
    webAvailable: true,
    canReact: true,
    tokenBudget: 6_000,
    searchHits: messages(100, 1, talk),
    replyChain: messages(10, 300, talk),
    recent: messages(100, 1_000, talk),
    files: [file('line of a log\n'.repeat(MEGABYTE / 14))],
    ...overrides,
  });

describe('a prompt with more than fits', () => {
  test.each([4_000, 6_000, 12_000])('holds a budget of %i tokens', (tokenBudget: number) => {
    const context = buildContext(crowded({ tokenBudget }));
    expect(promptTokens(context)).toBeLessThanOrEqual(tokenBudget);
    // And makes use of it.
    expect(promptTokens(context)).toBeGreaterThan(tokenBudget * 0.8);
  });

  test.each([
    ['backticks', '`'.repeat(MEGABYTE)],
    ['backticks one by one', '` '.repeat(MEGABYTE / 2)],
    ['empty lines', '\n'.repeat(MEGABYTE)],
    ['emoji', '😀'.repeat(MEGABYTE / 4)],
  ])('holds it for a file of %s as well, and ends no text in half a character', (_: string, text: string) => {
    const context = buildContext(crowded({ files: [file(text)], question: text.slice(0, 4_000) }));
    expect(promptTokens(context)).toBeLessThanOrEqual(6_000);
    expect(textOf(context, 'user').isWellFormed()).toBe(true);
    expect(outlineOf(textOf(context, 'user')).lines.at(-1)).toMatch(/^alice asks you: /);
  });

  test('holds it for a question of very many lines, each of which is indented', () => {
    const context = buildContext(crowded({ question: 'a\n'.repeat(20_000), files: [], replyChain: [] }));
    expect(promptTokens(context)).toBeLessThanOrEqual(6_000);
  });

  test('has the question, all ten replies and the start of the file before anything of the history', () => {
    const context = buildContext(crowded());
    const prompt = textOf(context, 'user');

    expect(prompt).toMatch(/alice asks you: What does the log say about the crash we talked about\?$/);
    const replied = under(context, 'The question is a reply to:');
    expect([...replied.matchAll(/^\[#\d+\] .* end of (\d+)$/gm)].map(([, n]) => Number(n))).toEqual(
      Array.from({ length: 10 }, (_: unknown, i: number): number => 300 + i),
    );
    expect(prompt).toContain('"server.log", not all of it:\n```\nline of a log\n');
    expect(prompt.split('line of a log').length).toBeGreaterThan(300);
  });

  test('has the newest messages without a gap, also when a search finds one of the others', () => {
    const recent = messages(100, 1_000, talk);
    const context = buildContext(crowded({ files: [], replyChain: [], recent, searchHits: [message(1_000, talk(1_000))] }));

    const shown = [...under(context, 'Latest messages in #general:').matchAll(/end of (\d+)$/gm)].map(([, n]) => Number(n));
    expect(shown.length).toBeGreaterThan(10);
    expect(shown.length).toBeLessThan(100);
    expect(shown).toEqual(recent.slice(-shown.length).map((_: StoredMessage, i: number): number => 1_100 - shown.length + i));
    expect(under(context, 'Search results')).toMatch(/end of 1000$/);
  });
});

describe('a file sent with the question', () => {
  test('stays whole when it fits, and the history makes room for it', () => {
    const text = 'a line of the file\n'.repeat(700);
    const context = buildContext(crowded({ files: [file(text)], replyChain: [] }));

    expect(textOf(context, 'user')).toContain(`"server.log":\n\`\`\`\n${text}\n\`\`\``);
    expect(promptTokens(context)).toBeLessThanOrEqual(6_000);
  });

  test('leaves room for a talk of some length when it has to be cut anyway', () => {
    const latest = under(buildContext(crowded({ replyChain: [], searchHits: [] })), 'Latest messages in #general:');
    expect(latest).toMatch(/end of 1099$/);
    expect(latest.split('\n').length).toBeGreaterThan(10);
  });

  test('is cut alone when a smaller one came with it, gets the space that one leaves, and they keep their order', () => {
    const big = file('x'.repeat(MEGABYTE), 'big.txt');
    const prompt = (files: FileText[]): string => textOf(buildContext(crowded({ files })), 'user');
    const shown = (text: string): number => /\nx+…/.exec(text)?.[0].length ?? 0;
    const both = prompt([big, file('all of it', 'small.txt')]);

    expect(both).toMatch(/"big\.txt", not all of it:\n```\nx+…\n```\n"small\.txt":\n```\nall of it\n```/);
    expect(shown(both)).toBeGreaterThan(shown(prompt([big])) * 0.9);
  });

  test('is said to be only a start when it was read only in part', () => {
    const prompt = textOf(buildContext(promptInput({ files: [{ name: 'a.txt', text: 'start', cut: true }] })), 'user');
    expect(prompt).toContain('"a.txt", not all of it:\n```\nstart\n```');
  });

  test('gets its part beside very long replies', () => {
    const replyChain = messages(10, 300, (n: number): string => `${n} ${'x'.repeat(4_000)}`);
    const context = buildContext(crowded({ replyChain }));
    expect(promptTokens(context)).toBeLessThanOrEqual(6_000);
    expect(textOf(context, 'user').split('line of a log').length).toBeGreaterThan(100);
    expect(under(context, 'The question is a reply to:')).toContain(' 309 xxx');
  });
});

describe('a long single message', () => {
  const long = `start ${'x'.repeat(5_000)} end`;

  test('of the history is cut in its middle, in any script, and is cited whole', () => {
    for (const text of [long, `start ${'語'.repeat(5_000)} end`]) {
      const context = buildContext(promptInput({ tokenBudget: 12_000, recent: [message(1, text)], searchHits: [message(0, text)] }));
      for (const heading of ['Latest messages', 'Search results']) {
        const [, shown = ''] = under(context, heading).split('alice: ');
        expect(shown).toMatch(/^start [^]+\(cut to fit\)[^]+ end$/);
        expect(Array.from(shown).length).toBeGreaterThan(1_150);
        expect(Array.from(shown).length).toBeLessThan(1_300);
      }
      expect(context.refs.get(1)?.content).toBe(text);
    }
  });

  test('is whole when the question replies to it, and cut only as far as it has to be', () => {
    const replying = (tokenBudget: number): Context => buildContext(promptInput({ tokenBudget, replyChain: [message(1, long)] }));

    expect(under(replying(6_000), 'The question is a reply to:')).toContain(long);
    const tight = replying(1_600);
    expect(promptTokens(tight)).toBeLessThanOrEqual(1_600);
    expect(under(tight, 'The question is a reply to:')).toMatch(/alice: start x+\n {4}… \(cut to fit\) …\n {4}x+ end$/);
  });
});

describe('cutting a text', () => {
  test('counts what it takes where it will stand', () => {
    const twice = (text: string): number => 2 * estimateTokens(text);
    for (const cut of [cutEnd, cutMiddle]) {
      expect(cut('a'.repeat(300), 100)).toBe('a'.repeat(300));
      expect(twice(cut('a'.repeat(300), 100, twice))).toBeLessThanOrEqual(100);
    }
  });

  test('gives an end to a space that is less than nothing', () => {
    expect(cutEnd('some text', -5)).toBe('…');
    expect(cutMiddle('some text', -5).trim()).toBe('… (cut to fit) …');
  });

  test('keeps characters of more than one unit whole', () => {
    expect(cutEnd('😀'.repeat(50), 20).isWellFormed()).toBe(true);
    expect(cutMiddleTo('😀'.repeat(50), 9)).toBe(`${'😀'.repeat(3)}\n… (cut to fit) …\n${'😀'.repeat(6)}`);
    expect(cutMiddleTo('😀'.repeat(9), 9)).toBe('😀'.repeat(9));
  });
});
