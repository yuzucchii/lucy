import { DiscordErrors, Routes } from '@slipher/testing';
import { PermissionFlagsBits } from 'seyfert';
import { afterEach, beforeEach, describe, expect, type MockInstance, test, vi } from 'vitest';
import { DIGEST_LIMITS } from '../../src/digest';
import { idAt } from '../../src/storage/snowflake';
import { ALICE, BOB, BOT, type Person, setup, type TestWorld } from '../fakeDiscord';
import { answerOf, DAY, HOUR, lines, MINUTE, nameLatest, NOW, prompt, write } from './reading';

const MISSING = 'I could not load all of it yet, so some messages may be missing here.';
const MOST = DIGEST_LIMITS.loadedChannels;
const NO_ACCESS = { status: 403, code: 50001, message: 'Missing Access' };
const VIEW = String(PermissionFlagsBits.ViewChannel | PermissionFlagsBits.ReadMessageHistory);

let world: TestWorld;

beforeEach(async () => {
  world = await setup({ now: () => NOW });
  world.model.state.answer = 'Nothing to worry about.';
  await nameLatest(world, world.general.id, null);
});
afterEach(async () => {
  await world.close();
});

const catchUp = (options?: Record<string, string>, person: Person = world.as(ALICE)): Promise<string> =>
  answerOf(person, (one: Person) => one.run('catchup', options));
const everywhere = (since?: string): Promise<string> => catchUp({ channel: 'everywhere', ...(since && { since }) });

/** Adds channels that everyone can read, but the bot only if it is let in. */
const addRooms = async (count: number, name: string, isOpenToBot: boolean = true): Promise<string[]> => {
  const rooms: string[] = [];
  const overwrites = isOpenToBot ? [] : [{ id: BOT, type: 'member' as const, deny: VIEW }];
  await world.bot.seed((builder): void => {
    for (let i = 0; i < count; i++) {
      rooms.push(builder.registerChannel(world.guild.id, { name: `${name}-${i}`, overwrites }).id);
    }
  });
  return rooms;
};
/** The channels that are asked for from now on. */
const watchLoads = (): (() => string[]) => {
  const sync: MockInstance<TestWorld['services']['history']['sync']> = vi.spyOn(world.services.history, 'sync');
  return () => sync.mock.calls.map(([channelId]) => channelId);
};
/** Has nothing but the latest messages of the general channel be there in time. */
const loadSlowly = (): unknown =>
  vi.spyOn(world.services.history, 'sync').mockResolvedValue({ latest: true, complete: false });

describe('everywhere', () => {
  test('neither loads nor misses anything of channels in which nobody ever wrote', async () => {
    for (const room of await addRooms(MOST + 1, 'empty')) await nameLatest(world, room, null);
    const loads = watchLoads();

    expect(await everywhere('3h')).not.toContain(MISSING);
    expect(loads()).toEqual([]);
  });

  test('loads the channels that were written in last, and misses the one that is left until the next time', async () => {
    const rooms = await addRooms(MOST + 1, 'busy');
    for (const [i, room] of rooms.entries()) await nameLatest(world, room, idAt(NOW - HOUR + i * MINUTE));
    const loads = watchLoads();

    expect(await everywhere('3h')).toContain(MISSING);
    expect(loads().toSorted()).toEqual(rooms.slice(1).toSorted());

    // The messages that Discord named are deleted, and the bot does not look for them again.
    expect(await everywhere('3h')).not.toContain(MISSING);
    expect(loads().slice(MOST)).toEqual(rooms.slice(0, 1));
  });

  test('loads channels of which nothing is known in the places that are left, the latest stored ones first', async () => {
    const [busy = '', ...unknown] = await addRooms(MOST + 3, 'room');
    await nameLatest(world, busy, idAt(NOW - HOUR));
    for (const [i, room] of unknown.entries()) {
      await write(world, ['hi'], HOUR - i * MINUTE, { channelId: room });
    }
    const loads = watchLoads();

    expect(await everywhere('3h')).not.toContain(MISSING);

    // Three of them find no place: those in which nobody wrote for the longest time.
    expect(loads().toSorted()).toEqual([busy, ...unknown.slice(3)].toSorted());
  });

  test('gives no place to a channel of which nothing is known when all are taken', async () => {
    const rooms = await addRooms(MOST, 'busy');
    for (const room of rooms) await nameLatest(world, room, idAt(NOW - HOUR));
    await addRooms(1, 'unknown');
    const loads = watchLoads();

    expect(await everywhere('3h')).not.toContain(MISSING);
    expect(loads().toSorted()).toEqual(rooms.toSorted());
  });

  test('says that something is missing when a channel cannot be loaded, unless it is gone', async () => {
    await addRooms(1, 'thread');
    vi.spyOn(world.client.logger, 'error').mockImplementation(() => undefined);
    const recover = world.bot.rest.fail(Routes.fetchMessages, { status: 500, code: 0, message: 'Internal Server Error' });
    expect(await everywhere('3h')).toContain(MISSING);

    recover();
    world.bot.rest.fail(Routes.fetchMessages, DiscordErrors.UnknownChannel);
    expect(await everywhere('3h')).not.toContain(MISSING);
  });

  test('says nothing of a channel that is left when what is missing there is older than the start', async () => {
    for (const room of await addRooms(MOST + 1, 'busy')) await nameLatest(world, room, idAt(NOW - 2 * DAY));
    await write(world, ['bye'], 5 * HOUR, { author: ALICE });

    // The week in which the start is looked for has them, the time since that message has not.
    expect(await everywhere()).not.toContain(MISSING);
  });

  test('leaves out what the bot cannot read, so that a channel with news gets its place', async () => {
    const closed = await addRooms(MOST, 'closed', false);
    const [quiet = ''] = await addRooms(1, 'quiet');
    await world.restart(async () => {
      await write(world, lines(6, 'while you slept'), 90 * MINUTE, { channelId: quiet });
    });
    await nameLatest(world, world.general.id, null);
    await nameLatest(world, quiet, idAt(NOW - 80 * MINUTE));
    for (const room of closed) await nameLatest(world, room, idAt(NOW - MINUTE));
    world.bot.rest.fail(Routes.fetchMessages, NO_ACCESS, {
      when: (_: unknown, { channelId = '' }: Record<string, string>): boolean => closed.includes(channelId),
    });
    const loads = watchLoads();

    const answer = await everywhere('3h');

    expect(loads()).toEqual([quiet]);
    expect(prompt(world)).toContain('Messages in #quiet-0 (6)');
    expect(answer).toContain('6 messages in the channels we can both read');
    expect(answer).not.toContain(MISSING);
  });

  test('tries every channel when the bot does not know its own roles', async () => {
    const [closed = ''] = await addRooms(1, 'closed', false);
    await nameLatest(world, closed, idAt(NOW - HOUR));
    await world.client.cache.members?.remove(BOT, world.guild.id);
    const loads = watchLoads();

    await everywhere('3h');

    expect(loads()).toEqual([closed]);
  });
});

describe('one channel', () => {
  test('that the bot cannot read is not loaded, and they are told what helps', async () => {
    const [closed = ''] = await addRooms(1, 'closed', false);
    const loads = watchLoads();
    const said = `I cannot read <#${closed}> myself. Whoever manages this server can let me in: I need View Channel and Read Message History in <#${closed}>, and Connect too if it is a voice channel.`;

    expect(await catchUp({ channel: 'closed-0' })).toBe(said);
    expect(await catchUp({}, world.as(ALICE, { channelId: closed }))).toBe(said);

    expect(loads()).toEqual([]);
    expect(world.model.requests).toEqual([]);
  });

  test('that is a private thread without the bot asks to have it let in', async () => {
    const inThread = world.as(BOB, { channelId: world.privateThread.id });

    expect(await catchUp({}, inThread)).toBe(
      `I am not in the thread <#${world.privateThread.id}>, so I cannot read it. Mention me there to let me in, then ask me again.`,
    );
  });

  test('that the bot cannot read is not summed up from a message on either', async () => {
    const [closed = ''] = await addRooms(1, 'closed', false);
    const [messageId = ''] = await write(world, ['hi'], HOUR, { channelId: closed });

    const answer = await answerOf(world.as(ALICE, { channelId: closed }), (one: Person) =>
      one.use('Summarize from here', messageId),
    );

    expect(answer).toContain(`I cannot read <#${closed}> myself.`);
  });

  test('is whole when all since their own last message is there, though older ones are still loading', async () => {
    await write(world, lines(3, 'long ago'), 5 * HOUR);
    const [own = ''] = await write(world, ['bye'], 3 * HOUR, { author: ALICE });
    const newestId = (await write(world, lines(6, 'the plan'), 2 * HOUR)).at(-1) ?? '';
    loadSlowly();
    await world.services.store.saveSync(world.general.id, { newestId, oldestId: own, reachedStart: false });

    const answer = await catchUp();
    expect(answer).toContain('6 messages');
    expect(answer).not.toContain(MISSING);

    expect(await catchUp({ since: '2d' })).toContain(MISSING);
  });
});
