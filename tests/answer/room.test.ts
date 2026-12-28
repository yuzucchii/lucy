import { writeFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, test } from 'vitest';
import { LIMITS, SOUL_MAX_CHARS } from '../../src/config';
import { estimateTokens } from '../../src/context/tokens';
import { BOB, OWNER, setup, type TestWorld } from '../fakeDiscord';
import { fakeMalachite } from '../fakeMalachite';

/** As many characters as Discord takes in one message, in a script that takes the most tokens. */
const LONGEST_MESSAGE = 2_000;

let world: TestWorld;

beforeEach(async () => {
  const { client } = fakeMalachite();
  world = await setup({ malachite: client, webSearch: true });
  // As the program does when it starts. An answer waits five seconds for them, and a busy machine takes longer to start
  // the stand-in for Malachite.
  await client.tools();
});
afterEach(async () => {
  await world.close();
});

test('the longest personality and question leave room for the rules, the guides and the last five messages', async () => {
  const personality = '語'.repeat(SOUL_MAX_CHARS);
  writeFileSync(world.soulFiles.path, personality);
  const said = Array.from({ length: 5 }, (_: unknown, i: number): string => `${i}${'話'.repeat(LONGEST_MESSAGE - 1)}`);
  for (const text of said) await world.post(text, { author: BOB });
  // Its words choose as many guides as there is room for.
  const asked = 'spawn an agent, run the test command, read the channel, commit the code, schedule it daily: ';
  const question = `${asked}${'問'.repeat(LONGEST_MESSAGE - asked.length - 30)}`;

  await world.post(question, { author: OWNER, mention: true });

  const request = world.model.requests[0];
  const [system = '', user = ''] = request?.messages.map(({ content }): string => content) ?? [];
  const offered = request?.options?.tools?.map(({ name }) => name) ?? [];
  expect(offered).toEqual(expect.arrayContaining(['search_messages', 'search_web', 'set_reminder', 'spawn_agent']));
  expect(system).toContain('You act for the person asking in Malachite');
  expect(system).toContain(personality);
  expect(system).toContain('### Which tool for what');
  expect(estimateTokens(system.slice(system.indexOf('### ')))).toBeGreaterThan(LIMITS.skillTokens / 2);
  expect(user).toContain(question);
  // Each is there, cut in its middle like every very long message of the history.
  for (const [i] of said.entries()) expect(user).toMatch(new RegExp(`^\\[#\\d+\\] .* bob: ${i}話+$`, 'm'));
  expect(estimateTokens(system) + estimateTokens(user)).toBeLessThanOrEqual(LIMITS.promptTokens);
});
