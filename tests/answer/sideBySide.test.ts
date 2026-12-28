import { Routes } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { DiscoveredTool } from '../../src/malachite/client';
import { BOB, setup, type TestWorld } from '../fakeDiscord';
import { ask, given } from './asking';
import { pause, TIMERS, timeOf } from './time';

// The real one, but it can be asked what it was given.
vi.mock('../../src/context/buildContext', { spy: true });

/** How long each stand-in takes, in milliseconds. */
const SLOW = 1_000;

let world: TestWorld;

beforeEach(() => void vi.useFakeTimers(TIMERS));
afterEach(async () => {
  vi.useRealTimers();
  await world.close();
});

/** Makes everything slow that an answer is gathered from, and counts how often it was waited for. */
function slowDown({ services, bot }: TestWorld): { waits: () => number } {
  let waits = 0;
  const slowly = async <T>(work: () => T | Promise<T>): Promise<T> => {
    waits++;
    await pause(SLOW);
    return work();
  };
  const request = bot.rest.request.bind(bot.rest);
  vi.spyOn(bot.rest, 'request').mockImplementation((...args) => slowly(() => request(...args)));
  const zoneOf = services.people.timeZoneOf.bind(services.people);
  vi.spyOn(services.people, 'timeZoneOf').mockImplementation((userId) => slowly(() => zoneOf(userId)));
  const personality = services.soul.personality.bind(services.soul);
  vi.spyOn(services.soul, 'personality').mockImplementation(() => slowly(personality));
  vi.spyOn(services.knowledge, 'forPrompt').mockImplementation(() => slowly(() => 'The office is on floor 3.'));
  vi.spyOn(services.files, 'read').mockImplementation(() =>
    slowly(() => ({ pictures: [], texts: [{ name: 'a.txt', text: 'buy milk', cut: false }], notes: [] })),
  );
  const tool = (name: string): DiscoveredTool => ({ name, description: '', inputSchema: { type: 'object' } });
  vi.spyOn(services.gate, 'isSetUp').mockReturnValue(true);
  vi.spyOn(services.gate, 'commandLineTool').mockImplementation(() => slowly(() => tool('mlc')));
  vi.spyOn(services.gate, 'tools').mockImplementation(() => slowly(() => [tool('list_channels')]));
  return { waits: () => waits };
}

describe('everything an answer is gathered from', () => {
  test('is read at the same time, so that it takes as long as the slowest and not as all together', async () => {
    world = await setup({ allowed: [[BOB, 'admin']] });
    const asked = await world.post('where do I find the password?', { author: BOB });
    await world.post('a secret password', { author: BOB, channelId: world.privateThread.id });
    const { waits } = slowDown(world);

    const answering = ask(
      world,
      'what is the wifi password?',
      { replyToId: asked, files: [{ name: 'a.txt', url: 'https://example.com/a.txt', size: 3 }] },
      BOB,
    );
    const took = await timeOf(answering);

    // The history, the thread, the message replied to, the time zone, the personality, the notes, the files, and the
    // command line and the other tools of Malachite.
    expect(waits()).toBe(9);
    expect(took).toBeGreaterThanOrEqual(SLOW);
    expect(took).toBeLessThan(1.1 * SLOW);
    // Nothing is missing for all that.
    const { searchHits, replyChain, serverNotes, files, personality, abilities, notes } = given();
    expect(searchHits.map(({ content }) => content)).toEqual(
      expect.arrayContaining(['The wifi password for the office is *correct-horse*', 'a secret password']),
    );
    expect(replyChain).toMatchObject([{ content: 'where do I find the password?' }]);
    expect(files).toMatchObject([{ text: 'buy milk' }]);
    expect({ serverNotes, abilities, notes }).toEqual({
      serverNotes: 'The office is on floor 3.',
      abilities: 'admin-tools',
      notes: [],
    });
    expect(personality).toBeTruthy();
    expect(world.malachiteTools()).toEqual(['mlc', 'list_channels']);
  });

  test('is asked for once for each question', async () => {
    world = await setup();
    const asked = await world.post('where do I find the password?', { author: BOB });
    await world.post('a secret password', { author: BOB, channelId: world.privateThread.id });
    await world.services.history.sync(world.general.id, world.guild.id);
    world.bot.rest.clearActions();
    const recorded = vi.spyOn(world.services.store, 'channelsIn');

    await ask(world, 'what is the wifi password?', { replyToId: asked }, BOB);

    expect(recorded).toHaveBeenCalledOnce();
    expect(world.bot.restCalls(Routes.fetchThreadMember)).toHaveLength(1);
    expect(world.bot.restCalls(Routes.fetchMessage)).toHaveLength(1);
    expect(world.bot.restCalls(Routes.fetchMessages)).toHaveLength(0);
  });
});
