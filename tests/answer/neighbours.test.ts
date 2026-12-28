import type { ApiChannel, ApiUser } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { ALICE, BOB, setup, type TestWorld } from '../fakeDiscord';
import { ask, given } from './asking';

// The real one, but it can be asked what it was given.
vi.mock('../../src/context/buildContext', { spy: true });

let world: TestWorld;

beforeEach(async () => {
  world = await setup();
});
afterEach(async () => {
  await world.close();
});

/** Has a hit written into a channel with talk around it, and gives the words of that talk. */
async function talkAround(hit: string, topic: string, channel: ApiChannel): Promise<void> {
  const roles = [world.staffRole.id];
  for (const text of [`${topic} minus two`, `${topic} minus one`, hit, `${topic} plus one`, `${topic} plus two`]) {
    await world.post(text, { author: BOB, channelId: channel.id, roles });
  }
}

/**
 * Asks in the general channel, whose latest messages have nothing to do with it, and gives the texts of what was found
 * for it, in their order.
 */
async function askAbout(question: string, user: ApiUser = ALICE, roles: string[] = []): Promise<string[]> {
  for (let n = 1; n <= 31; n++) await world.post(`chatter ${n}`, { author: BOB });
  await ask(world, question, { asker: { id: user.id, name: user.username, roleIds: roles } });
  return given().searchHits.map(({ content }) => content);
}

describe('a message that matches the question', () => {
  test('brings the one right before it and the one right after it, and no more', async () => {
    await talkAround('the parcel is at reception', 'delivery', world.general);

    expect(await askAbout('where is the parcel?')).toEqual([
      'the parcel is at reception',
      'delivery minus one',
      'delivery plus one',
    ]);
  });

  test('brings nothing from a channel that the person asking may not read', async () => {
    await talkAround('the parcel is at reception', 'delivery', world.staff);

    expect(await askAbout('where is the parcel?', ALICE)).toEqual([]);
    expect(world.model.prompts.at(-1)).not.toMatch(/reception|delivery/);

    expect(await askAbout('where is the parcel?', BOB, [world.staffRole.id])).toHaveLength(3);
  });

  test('is left out when it is from such a channel, even if the search should give it', async () => {
    const secret = await world.post('the parcel is at reception', {
      author: BOB,
      channelId: world.staff.id,
      roles: [world.staffRole.id],
    });
    const message = await world.services.store.get(secret);
    if (!message) throw new Error('The message was not stored.');
    vi.spyOn(world.services.search, 'search').mockResolvedValue([{ message, score: 1 }]);

    expect(await askAbout('where is the parcel?', ALICE)).toEqual([]);
    expect(world.model.prompts.at(-1)).not.toContain('reception');
    expect(await askAbout('where is the parcel?', BOB, [world.staffRole.id])).toEqual(['the parcel is at reception']);
  });

  test('brings them only when it is one of the best three', async () => {
    const around = vi.spyOn(world.services.store, 'around');
    for (const topic of ['alpha', 'beta', 'gamma', 'delta', 'epsilon']) {
      await talkAround(`the parcel of ${topic}`, topic, world.general);
    }

    const found = await askAbout('parcel');

    expect(around).toHaveBeenCalledTimes(3);
    // The best three each with its two, and then the other two by themselves.
    expect(found.map((text) => text.startsWith('the parcel of'))).toEqual([
      ...[true, false, false],
      ...[true, false, false],
      ...[true, false, false],
      ...[true, true],
    ]);
  });

  test('does not bring what the prompt holds anyway, nor the question itself', async () => {
    await world.post('before it', { author: BOB });
    await world.post('the parcel is at reception', { author: BOB });

    await world.post('where is the parcel?', { mention: true });

    const prompt = world.model.prompts.at(-1) ?? '';
    for (const text of ['before it', 'the parcel is at reception']) expect(prompt.split(text), text).toHaveLength(2);
    expect(given().searchHits.map(({ content }) => content)).toEqual(['the parcel is at reception', 'before it']);
  });

  test('comes alone when what is around it cannot be read, and the log says why', async () => {
    await talkAround('the parcel is at reception', 'delivery', world.general);
    vi.spyOn(world.services.store, 'around').mockRejectedValue(new Error('The disk is gone.'));
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();

    expect(await askAbout('where is the parcel?')).toEqual(['the parcel is at reception']);
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('around message'), new Error('The disk is gone.'));
  });
});
