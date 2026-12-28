import { afterEach, beforeEach, describe, expect, type Mock, test, vi } from 'vitest';
import { z } from 'zod';
import type { Invocation } from '../../src/chat';
import { GatewayError } from '../../src/llm/gateway';
import { defineTool } from '../../src/tools/tool';
import { ALICE, OWNER, setup, type TestWorld } from '../fakeDiscord';
import { fakeMalachite } from '../fakeMalachite';
import { ask } from './asking';

let world: TestWorld;
/** The time, which only the stand-ins of a test move. */
let now: number;
/** What the bot logs that is no trouble. */
let info: Mock<(...line: unknown[]) => void>;

beforeEach(async () => {
  now = Date.UTC(2026, 5, 1, 12);
  const { client } = fakeMalachite();
  world = await setup({ now: () => now, malachite: client });
  // As the program does when it starts. An answer waits five seconds for them, and a busy machine takes longer to start
  // the stand-in for Malachite.
  await client.tools();
  info = vi.spyOn(world.client.logger, 'info').mockReturnValue();
  // What the model is given takes 0.2 seconds, and each look at the clock 0.35.
  vi.spyOn(world.services.knowledge, 'forPrompt').mockImplementation(async () => {
    now += 200;
    return '';
  });
  const look = defineTool({
    name: 'look_at_the_clock',
    description: '',
    input: z.object({}),
    status: (): string => 'looking',
    run: async (): Promise<string> => {
      now += 350;
      return 'It is noon.';
    },
  });
  Object.assign(world.services, { ownTools: { messages: [look], web: [], reminders: [] } });
});
afterEach(async () => {
  await world.close();
});

const LOOK = { name: 'look_at_the_clock' };
/** The lines about answers in the log. */
const lines = (): unknown[] => info.mock.calls.flatMap(([line]) => (String(line).startsWith('Answered') ? [line] : []));
/** Asks, and has the model take a while in the middle of its answer. */
async function askSlowly(until: string, ms: number, more: Partial<Invocation> = {}): Promise<void> {
  const held = world.model.hold(until);
  const answering = ask(world, 'what time is it?', more);
  await held.reached;
  now += ms;
  held.release();
  await answering;
}

describe('how long an answer took', () => {
  test('is one line in the log, and is remembered', async () => {
    const add = vi.spyOn(world.services.timings, 'add');
    world.model.state.turns = [[LOOK, LOOK]];
    world.model.state.answer = 'It is noon. Time for lunch.';
    world.model.state.usage = { prompt: 1_560, completion: 120 };

    await askSlowly('It is noon.', 1_400, { onText: (): void => undefined });

    expect(lines()).toEqual([
      'Answered 8000… in 2.3 s (context 0.2 s, first words 0.9 s, 2 tool calls, 3120 + 240 tokens).',
    ]);
    expect(add).toHaveBeenCalledExactlyOnceWith({ totalMs: 2_300, contextMs: 200, firstTextMs: 900, toolCalls: 2 });
    expect(world.services.timings.summary()).toEqual({
      count: 1,
      medianTotalMs: 2_300,
      slowestTotalMs: 2_300,
      medianFirstTextMs: 900,
    });
  });

  test('leaves out what nobody knows: the first words when nobody was told them, and the tokens', async () => {
    world.model.state.turns = [[LOOK]];

    await ask(world, 'what time is it?');

    expect(lines()).toEqual(['Answered 8000… in 0.6 s (context 0.2 s, 1 tool call).']);
    expect(world.services.timings.summary()).toMatchObject({ count: 1, medianFirstTextMs: undefined });
  });

  test('says that no tool was called when none was', async () => {
    await ask(world, 'hello');

    expect(lines()).toEqual(['Answered 8000… in 0.2 s (context 0.2 s, 0 tool calls).']);
  });

  test('counts from the first word that can be seen', async () => {
    world.model.state.answer = '[react 🎉] Well done.';

    await askSlowly('[react 🎉]', 1_000, { onText: (): void => undefined });

    expect(lines()).toEqual(['Answered 8000… in 1.2 s (context 0.2 s, first words 1.2 s, 0 tool calls).']);
  });

  test('is told of an answer that was stopped as well, whether it was begun or not', async () => {
    const stop = new AbortController();
    world.model.state.answer = 'One two three';
    const held = world.model.hold('One');
    const answering = ask(world, 'count', { signal: stop.signal, onText: (): void => undefined });
    await held.reached;
    now += 500;
    stop.abort();
    await answering;
    held.release();
    expect(lines()).toEqual(['Answered 8000… in 0.7 s (stopped, context 0.2 s, first words 0.2 s, 0 tool calls).']);

    const gathering = new AbortController();
    vi.spyOn(world.services.knowledge, 'forPrompt').mockImplementation(async () => {
      now += 300;
      gathering.abort();
      return '';
    });
    await ask(world, 'count', { signal: gathering.signal });

    expect(lines().at(-1)).toBe('Answered 8000… in 0.3 s (stopped, context 0.3 s, 0 tool calls).');
    expect(world.services.timings.summary().count).toBe(2);
  });

  test('is not told of a question that got no answer from the model', async () => {
    vi.spyOn(world.client.logger, 'error').mockReturnValue();
    world.model.state.turns = [new GatewayError('Too many requests.', 429)];
    await expect(ask(world, 'hello')).rejects.toThrow('Too many requests.');
    // This one fails when a tool has run.
    world.model.state.turns = [[LOOK], new GatewayError('Too many requests.', 429)];
    await ask(world, 'hello');
    const alice = { kind: 'user', id: ALICE.id } as const;
    await world.services.access.save(OWNER.id, alice, { level: 'member', dailyQuestions: 1 });
    await ask(world, 'hello');

    expect(lines()).toEqual([]);
    expect(world.services.timings.summary().count).toBe(0);
  });

  test('is told by itself of what follows a confirmation, without what came before it', async () => {
    world.model.state.usage = { prompt: 100, completion: 10 };
    world.model.state.turns = [[LOOK, { name: 'spawn_agent', args: { task: 'x' } }], [LOOK]];
    const { replies } = await ask(world, 'start an agent', {}, OWNER);
    const id = /malachite:confirm:([\w-]+)/.exec(JSON.stringify(replies))?.[1] ?? '';
    expect(lines()).toEqual([
      expect.stringMatching(/^Answered \d{4}… in 0\.6 s \(context 0\.2 s, 2 tool calls, 100 \+ 10 tokens\)\.$/),
    ]);
    // The owner has gone for lunch.
    now += 3 * 60_000;
    const confirmed = await world.services.gate.confirm(OWNER.id, id);
    if (confirmed.kind !== 'ran') throw new Error('No call was confirmed.');

    await confirmed.resume(confirmed.result, { id: OWNER.id, roleIds: [] });

    expect(lines().at(-1)).toMatch(/^Answered \d{4}… in 0\.3 s \(context 0\.0 s, 1 tool call, 200 \+ 20 tokens\)\.$/);
    expect(lines()).toHaveLength(2);
  });
});
