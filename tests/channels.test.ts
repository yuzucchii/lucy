import { Routes } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { DISCORD_WAIT_MS, THREAD_MEMBER_MS } from '../src/config';
import { readableChannelIds, ThreadMembers } from '../src/discord/channels';
import { ask } from './answer/asking';
import { settle, TIMERS } from './answer/time';
import { ALICE, BOB, setup, type TestWorld } from './fakeDiscord';

let world: TestWorld;
let now: number;

beforeEach(async () => {
  now = Date.UTC(2026, 5, 1, 12);
  world = await setup({ now: () => now });
  // Bob is in the private thread, and Alice is not.
  await world.post('the parcel is a surprise', { author: BOB, channelId: world.privateThread.id });
});
afterEach(async () => {
  vi.useRealTimers();
  await world.close();
});

/** Asks for the parcel, and says whether the private thread was looked in. */
async function findsIt(user: typeof ALICE = BOB): Promise<boolean> {
  await ask(world, 'where is the parcel?', {}, user);
  return world.model.prompts.at(-1)?.includes('the parcel is a surprise') ?? false;
}
/** How often Discord was asked who is in a private thread. */
const asked = (): number => world.bot.restCalls(Routes.fetchThreadMember).length;

describe('who is in a private thread', () => {
  test('is asked for once in a minute, however many questions come in a row', async () => {
    for (let question = 1; question <= 10; question++) expect(await findsIt()).toBe(true);
    expect(asked()).toBe(1);

    now += THREAD_MEMBER_MS - 1;
    expect(await findsIt()).toBe(true);
    expect(asked()).toBe(1);
    now += 1;
    expect(await findsIt()).toBe(true);
    expect(asked()).toBe(2);
  });

  test('is remembered for each person, and also of those who are not in it', async () => {
    expect([await findsIt(BOB), await findsIt(ALICE)]).toEqual([true, false]);
    expect([await findsIt(ALICE), await findsIt(BOB)]).toEqual([false, true]);

    expect(asked()).toBe(2);
  });

  test('can be out of date for a minute, and no longer', async () => {
    expect(await findsIt()).toBe(true);
    world.server.leave(BOB);

    now += THREAD_MEMBER_MS - 1;
    expect(await findsIt()).toBe(true);
    now += 1;
    expect(await findsIt()).toBe(false);
  });

  test('is asked for again right away when the clock is set back, which says nothing of how long ago it was', async () => {
    await findsIt();
    now -= 60 * 60_000;

    await findsIt();

    expect(asked()).toBe(2);
  });

  test('is not known when Discord fails: the thread is left out, the log says why, and it is asked again', async () => {
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
    world.bot.rest.fail(Routes.fetchThreadMember, { status: 500, code: 0, message: 'Oops' }, { times: 1 });

    expect(await findsIt()).toBe(false);
    expect(logged).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(`who is in thread ${world.privateThread.id}`),
      expect.anything(),
    );
    expect(await findsIt()).toBe(true);
  });

  test('is no trouble worth a line in the log when the bot itself was put out of it', async () => {
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
    world.bot.rest.fail(Routes.fetchThreadMember, { status: 403, code: 50001, message: 'Missing Access' });

    expect([await findsIt(), await findsIt()]).toEqual([false, false]);

    expect(asked()).toBe(1);
    expect(logged).not.toHaveBeenCalled();
  });

  test('is not waited for longer than an answer may take, and counts for the next question once it is there', async () => {
    vi.useFakeTimers(TIMERS);
    const slow = world.bot.rest.gateNext(Routes.fetchThreadMember);
    const asking = findsIt();
    await slow.hit;
    await vi.advanceTimersByTimeAsync(DISCORD_WAIT_MS);
    expect(await asking).toBe(false);

    slow.release();
    expect(await findsIt()).toBe(true);
    expect(asked()).toBe(1);
  });

  test('is asked for each time where nobody remembers it', async () => {
    const bob = { id: BOB.id, roleIds: [] };
    const readable = (): Promise<string[]> =>
      readableChannelIds(world.client, world.services.store, world.guild.id, bob);
    expect(await readable()).toContain(world.privateThread.id);
    world.server.leave(BOB);

    expect(await readable()).not.toContain(world.privateThread.id);
    expect(asked()).toBe(2);
  });

  test('is in the log once when Discord fails only after the answer went without it', async () => {
    vi.useFakeTimers(TIMERS);
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
    const slow = Promise.withResolvers<never>();
    vi.spyOn(world.client.threads, 'fetchMember').mockReturnValueOnce(slow.promise);
    const asking = [findsIt(), findsIt()];
    await settle();
    await vi.advanceTimersByTimeAsync(DISCORD_WAIT_MS);
    expect(await Promise.all(asking)).toEqual([false, false]);
    expect(logged).not.toHaveBeenCalled();

    slow.reject(new Error('Discord is down.'));
    await settle();

    expect(logged).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(`who is in thread ${world.privateThread.id}`),
      new Error('Discord is down.'),
    );
  });
});

describe('what is remembered of who is in private threads', () => {
  /** What Discord says of someone who is in a thread. */
  const inside = { id: '1', user_id: '2', join_timestamp: '2026-01-01T00:00:00.000Z', flags: 0 };
  /** Remembers what a stand-in for Discord says, which has everyone in every thread. */
  const remember = () => {
    const fetchMember = vi.spyOn(world.client.threads, 'fetchMember').mockResolvedValue(inside);
    const members = new ThreadMembers(world.client, () => now);
    /** How many answers are kept. Nobody can tell from outside, because an old one is not used any more. */
    const kept = (): number => z.map(z.string(), z.unknown()).parse(Reflect.get(members, 'known')).size;
    return { fetchMember, members, kept };
  };

  test('goes a minute later, when somebody new is asked for, so that it does not grow for as long as the bot runs', async () => {
    const { members, kept } = remember();
    for (let person = 1; person <= 500; person++) {
      now += 2 * THREAD_MEMBER_MS;
      await members.includes('1', String(person));
    }
    expect(kept()).toBe(1);

    now += THREAD_MEMBER_MS - 1;
    await members.includes('1', 'one more');
    expect(kept()).toBe(2);
    now += 1;
    await members.includes('1', 'and another');
    expect(kept()).toBe(2);
  });

  test('counts from when Discord answered, and goes as well when the clock was set back', async () => {
    const { fetchMember, members, kept } = remember();
    await members.includes('1', 'alice');
    now += THREAD_MEMBER_MS;
    await members.includes('1', 'alice');
    now += THREAD_MEMBER_MS - 1;
    await members.includes('1', 'bob');
    expect(await members.includes('1', 'alice')).toBe(true);
    expect(fetchMember).toHaveBeenCalledTimes(3);
    expect(kept()).toBe(2);

    now -= 60 * 60_000;
    await members.includes('1', 'carol');
    expect(kept()).toBe(1);
  });

  test('stays while Discord is still being asked, so that nobody asks the same again', async () => {
    vi.useFakeTimers(TIMERS);
    const { fetchMember, members } = remember();
    const slow = Promise.withResolvers<typeof inside>();
    fetchMember.mockReturnValueOnce(slow.promise);
    const early = members.includes('1', 'alice');
    await vi.advanceTimersByTimeAsync(DISCORD_WAIT_MS);
    expect(await early).toBe(false);

    now += 2 * THREAD_MEMBER_MS;
    await members.includes('1', 'bob');
    const late = members.includes('1', 'alice');
    slow.resolve(inside);

    expect(await late).toBe(true);
    expect(fetchMember.mock.calls.map(([, userId]) => userId)).toEqual(['alice', 'bob']);
  });

  test('stays also while an answer that is too old is asked for anew', async () => {
    vi.useFakeTimers(TIMERS);
    const { fetchMember, members } = remember();
    await members.includes('1', 'alice');
    now += 2 * THREAD_MEMBER_MS;
    const slow = Promise.withResolvers<typeof inside>();
    fetchMember.mockReturnValueOnce(slow.promise);
    const first = members.includes('1', 'alice');

    await members.includes('1', 'bob');
    const second = members.includes('1', 'alice');
    slow.resolve(inside);

    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(fetchMember.mock.calls.map(([, userId]) => userId)).toEqual(['alice', 'alice', 'bob']);
  });
});
