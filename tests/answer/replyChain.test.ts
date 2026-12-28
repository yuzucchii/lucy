import { DiscordErrors, Routes } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DISCORD_WAIT_MS } from '../../src/config';
import { ALICE, BOB, setup, type TestWorld } from '../fakeDiscord';
import { ask, given } from './asking';
import { settle, TIMERS } from './time';

// The real one, but it can be asked what it was given.
vi.mock('../../src/context/buildContext', { spy: true });

const NOT_WHOLE = 'Not all of the messages that this question replies to could be read.';
/** What Discord answers when something is wrong with it. */
const DOWN = { status: 500, code: 0, message: 'Internal Server Error' };

let world: TestWorld;

beforeEach(async () => {
  world = await setup();
});
afterEach(async () => {
  vi.useRealTimers();
  await world.close();
});

/** Has Alice and Bob reply to each other in turn, and gives the ids of what they wrote. */
async function conversation(length: number): Promise<string[]> {
  const ids: string[] = [];
  for (let n = 1; n <= length; n++) {
    ids.push(await world.post(`reply ${n}`, { author: n % 2 ? ALICE : BOB, replyTo: ids.at(-1) }));
  }
  world.bot.rest.clearActions();
  return ids;
}

/** The texts of the messages the last question replied to, as the model was given them. */
const repliedTo = (): string[] | undefined => given().replyChain?.map(({ content }) => content);
const requests = (): number => world.bot.restCalls(Routes.fetchMessage).length;

describe('what a question replies to', () => {
  test('is followed six messages back with three requests, and the model reads it oldest first', async () => {
    const ids = await conversation(8);

    await world.post('and you?', { author: BOB, mention: true, replyTo: ids.at(-1) });

    expect(repliedTo()).toEqual(['reply 3', 'reply 4', 'reply 5', 'reply 6', 'reply 7', 'reply 8']);
    expect(requests()).toBe(3);
    expect(given().notes).not.toContain(NOT_WHOLE);
  });

  test('is read whole when it is shorter, also with what the bot itself has said', async () => {
    world.model.state.answer = 'On the fridge.';
    await world.post('where is it?', { mention: true });
    const [answer] = world.shown(world.general.id);

    await world.post('which fridge?', { mention: true, replyTo: answer?.id });

    expect(repliedTo()).toEqual([expect.stringContaining('where is it?'), 'On the fridge.']);
  });

  test('is nothing without a reply, and nothing is asked for then', async () => {
    await conversation(2);

    await world.post('hello', { mention: true });

    expect(repliedTo()).toBeUndefined();
    expect(requests()).toBe(0);
  });

  test('ends at a message that is gone, whether Discord says so with the one after it or when it is asked', async () => {
    const ids = await conversation(6);
    // The one before the last is gone: Discord gives nothing in its place.
    Object.assign(world.server.message(ids[5] ?? ''), { referenced_message: null });
    await ask(world, 'and?', { replyToId: ids[5] });
    expect(repliedTo()).toEqual(['reply 6']);
    expect(requests()).toBe(1);

    const [first = '', ...rest] = await conversation(4);
    await world.client.messages.delete(first, world.general.id);
    await world.bot.emit('MESSAGE_DELETE', { id: first, channel_id: world.general.id, guild_id: world.guild.id });
    await ask(world, 'and?', { replyToId: rest[1] });
    expect(repliedTo()).toEqual(['reply 2', 'reply 3']);
    expect(given().notes).not.toContain(NOT_WHOLE);
  });

  test('stops at a message that was forwarded and at one that answers nothing', async () => {
    const [first = '', second = ''] = await conversation(2);
    // A forwarded message names the one it shows, which may be of another channel.
    Object.assign(world.server.message(second), {
      type: 0,
      referenced_message: undefined,
      message_reference: { type: 1, message_id: first, channel_id: world.general.id },
    });

    await ask(world, 'and?', { replyToId: second });

    expect(repliedTo()).toEqual(['reply 2']);
    expect(requests()).toBe(1);
  });

  test('is asked for one by one where Discord did not look for it', async () => {
    const ids = await conversation(3);
    for (const id of ids) Object.assign(world.server.message(id), { referenced_message: undefined });

    await ask(world, 'and?', { replyToId: ids[2] });

    expect(repliedTo()).toEqual(['reply 1', 'reply 2', 'reply 3']);
  });

  test('is what was there after a while when Discord is slow, and nothing more is asked for then', async () => {
    const ids = await conversation(8);
    vi.useFakeTimers(TIMERS);
    const warned = vi.spyOn(world.client.logger, 'warn').mockReturnValue();
    // The first request passes, and the second is held.
    const slow = world.bot.rest.gateNext(({ route }): boolean => route.endsWith(`/messages/${ids[5]}`));
    const asking = ask(world, 'and?', { replyToId: ids[7] });
    await slow.hit;
    await vi.advanceTimersByTimeAsync(DISCORD_WAIT_MS);
    await asking;

    expect(repliedTo()).toEqual(['reply 7', 'reply 8']);
    expect(given().notes).toContain(NOT_WHOLE);
    expect(warned).toHaveBeenCalledExactlyOnceWith(
      'Discord did not give all the messages a question replies to in time.',
    );
    slow.release();
    await settle();
    expect(world.bot.restCalls(Routes.fetchMessage).at(-1)?.response).toBeDefined();
    expect(requests()).toBe(2);
  });

  test('is the message itself, as the bot has stored it, when Discord says nothing at all in time', async () => {
    const ids = await conversation(3);
    vi.useFakeTimers(TIMERS);
    const slow = world.bot.rest.gateNext(Routes.fetchMessage);
    const asking = ask(world, 'and?', { replyToId: ids[2] });
    await slow.hit;
    await vi.advanceTimersByTimeAsync(DISCORD_WAIT_MS);
    await asking;

    expect(repliedTo()).toEqual(['reply 3']);
    expect(given().notes).toContain(NOT_WHOLE);
    slow.release();
  });

  test('is in the log also when Discord fails only after the answer went without it', async () => {
    const ids = await conversation(3);
    vi.useFakeTimers(TIMERS);
    vi.spyOn(world.client.logger, 'warn').mockReturnValue();
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
    world.bot.rest.fail(Routes.fetchMessage, DOWN);
    const slow = world.bot.rest.gateNext(Routes.fetchMessage);
    const asking = ask(world, 'and?', { replyToId: ids[2] });
    await slow.hit;
    await vi.advanceTimersByTimeAsync(DISCORD_WAIT_MS);
    await asking;
    expect(logged).not.toHaveBeenCalled();

    slow.release();
    await settle();

    expect(logged).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('the messages a question replies to'),
      expect.anything(),
    );
  });

  test('is no trouble worth a line in the log when the question is stopped while Discord is slow', async () => {
    const ids = await conversation(3);
    vi.useFakeTimers(TIMERS);
    const warned = vi.spyOn(world.client.logger, 'warn').mockReturnValue();
    const slow = world.bot.rest.gateNext(Routes.fetchMessage);
    const stop = new AbortController();
    const asking = ask(world, 'and?', { replyToId: ids[2], signal: stop.signal });
    await slow.hit;
    stop.abort();
    await asking;

    await vi.advanceTimersByTimeAsync(DISCORD_WAIT_MS);

    expect(warned).not.toHaveBeenCalled();
    slow.release();
  });

  test('is what came before a failure, which the log has and the model is told', async () => {
    const ids = await conversation(8);
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
    world.bot.rest.fail(Routes.fetchMessage, DOWN, { when: ({ route }) => !route.endsWith(`/messages/${ids[7]}`) });

    await ask(world, 'and?', { replyToId: ids[7] });

    expect(repliedTo()).toEqual(['reply 7', 'reply 8']);
    expect(given().notes).toContain(NOT_WHOLE);
    expect(logged).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining('the messages a question replies to'),
      expect.anything(),
    );
  });

  test('is not shown to someone who may not read the channel any more', async () => {
    const secret = await world.post('between us', { author: BOB, channelId: world.staff.id });
    const reply = { channelId: world.staff.id, replyToId: secret };
    const search = vi.spyOn(world.services.search, 'search');

    await ask(world, 'what was that?', reply, ALICE);
    expect(repliedTo()).toBeUndefined();
    expect(world.model.prompts.at(-1)).not.toContain('between us');
    // Nor does it decide what is found for them.
    expect(search.mock.lastCall?.[0].query).toBe('what was that?');

    await ask(world, 'what was that?', { ...reply, asker: { id: BOB.id, name: 'bob', roleIds: [world.staffRole.id] } });
    expect(repliedTo()).toEqual(['between us']);
    expect(search.mock.lastCall?.[0].query).toBe('what was that?\nbetween us');
  });

  test('is searched for as well when the question is about it, stored or not', async () => {
    const lost = await world.post('mango', { author: BOB });
    const search = vi.spyOn(world.services.search, 'search');

    await ask(world, 'who wrote this?', { replyToId: lost });
    expect(search.mock.lastCall?.[0]).toMatchObject({ query: 'who wrote this?\nmango', excludeIds: [lost] });

    vi.spyOn(world.services.store, 'get').mockResolvedValue(undefined);
    await ask(world, 'who wrote this?', { replyToId: lost });
    expect(search.mock.lastCall?.[0]).toMatchObject({ query: 'who wrote this?\nmango', excludeIds: [lost] });
  });

  test('is gone for good when Discord says so, whatever the bot has stored', async () => {
    const [only = ''] = await conversation(1);
    world.bot.rest.fail(Routes.fetchMessage, DiscordErrors.UnknownMessage);
    // It is among the latest messages of the channel as well, where a deletion would have been told.
    await ask(world, 'and?', { replyToId: only });

    expect(repliedTo()).toBeUndefined();
    expect(given().notes).not.toContain(NOT_WHOLE);
  });
});
