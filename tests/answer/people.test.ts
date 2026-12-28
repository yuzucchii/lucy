import { type ApiUser, Routes } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { LIMITS } from '../../src/config';
import { estimateTokens } from '../../src/context/tokens';
import type { Detail } from '../../src/profiles/detail';
import { ALICE, BOB, OWNER, setup, STRANGER, type TestWorld } from '../fakeDiscord';
import { id } from '../helpers';
import { ask, given } from './asking';
import { settle, TIMERS } from './time';

// The real one, but it can be asked what it was given.
vi.mock('../../src/context/buildContext', { spy: true });

let world: TestWorld;

beforeEach(async () => {
  world = await setup();
});
afterEach(async () => {
  vi.useRealTimers();
  await world.close();
});

/** Notes things about someone, as if they had said them in the general channel. */
async function note(user: ApiUser, ...texts: string[]): Promise<void> {
  const details = texts.map((text): Detail => ({
    category: 'interest',
    text,
    guildId: world.guild.id,
    channelId: world.general.id,
    messageId: id(1),
    date: '2026-01-01',
  }));
  await world.services.profiles.add(user.id, details, () => Promise.resolve(true));
}

describe('the people a question mentions', () => {
  test('are told to the model by the names they go by, and by their ids where Discord names none', async () => {
    await world.post(`did <@${BOB.id}> tell <@!${STRANGER.id}> or <@700000000000000099>?`, { mention: true });

    expect(given().question).toBe(`did @${BOB.username} tell @${STRANGER.username} or <@700000000000000099>?`);
  });
});

describe('what is noted about the people of a question', () => {
  test('begins with whoever asks, then come those it names and then those who wrote the messages, each once', async () => {
    for (const user of [ALICE, BOB, OWNER, STRANGER]) await note(user, `likes what ${user.username} likes`);
    await world.post('hello', { author: BOB });
    await world.post('hello to you', { author: ALICE });

    await ask(world, `does <@${STRANGER.id}> know <@${ALICE.id}>?`, { mentioned: [{ id: OWNER.id, name: 'the boss' }] });

    expect(given().people?.split('\n')).toEqual([
      `${ALICE.username} (interest, 2026-01-01): likes what ${ALICE.username} likes`,
      `the boss (interest, 2026-01-01): likes what ${OWNER.username} likes`,
      `"<@${STRANGER.id}>" (interest, 2026-01-01): likes what ${STRANGER.username} likes`,
      `bob (interest, 2026-01-01): likes what ${BOB.username} likes`,
    ]);
  });

  test('is read for whoever asks while the messages are still loading, and for their writers after that', async () => {
    await note(BOB, 'collects stamps');
    const read = vi.spyOn(world.services.profiles, 'read');
    vi.useFakeTimers(TIMERS);
    const slow = world.bot.rest.gateNext(Routes.fetchMessages);
    const answering = ask(world, 'who has stamps?');
    await slow.hit;
    await settle();
    expect(read.mock.calls).toEqual([[ALICE.id]]);

    slow.release();
    await answering;

    // Bob wrote the only message there is.
    expect(read.mock.calls).toEqual([[ALICE.id], [BOB.id]]);
    expect(given().people).toContain('collects stamps');
  });

  test('stays within its share of the prompt, all of them together', async () => {
    const much = (what: string): string[] =>
      Array.from({ length: 12 }, (_: unknown, i: number): string => `${what} ${i} ${'and more '.repeat(12)}`.trim());
    await note(ALICE, ...much('alice'));
    await note(BOB, ...much('bob'));

    await ask(world, 'who likes what?');

    const people = given().people ?? '';
    expect(people).toContain('alice');
    expect(people).toContain('bob 11');
    expect(people).not.toContain('bob 0');
    expect(estimateTokens(people)).toBeLessThanOrEqual(LIMITS.profileTokens);
  });

  test('is not read while the host has switched it off', async () => {
    await world.close();
    world = await setup({ profilesOn: false });
    const read = vi.spyOn(world.services.profiles, 'read');

    await ask(world, 'who likes what?');

    expect(read).not.toHaveBeenCalled();
    expect(given().people).toBe('');
  });
});
