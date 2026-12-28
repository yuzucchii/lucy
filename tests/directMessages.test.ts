import type { ApiUser } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { BOT_PERMISSIONS } from '../src/discord/invite';
import { ALICE, BOB, OWNER, setup, STRANGER, type TestWorld } from './fakeDiscord';

const PRIVATELY = 'or use `/ask` with `private:True` there if only you shall see the answer.';

describe('a direct message to the bot', () => {
  let world: TestWorld;
  beforeEach(async () => {
    world = await setup({ allowed: [[ALICE, 'member']], botPermissions: BOT_PERMISSIONS });
  });
  afterEach(() => world.close());

  /** Has somebody write to the bot directly, and gives back the id of the message. */
  const writeTo = (author: ApiUser, content: string = 'When is the meeting?'): Promise<string> =>
    world.post(content, { author, channelId: world.server.directChannel(author.id) });
  const told = (author: ApiUser): string[] => world.direct(author.id).map(({ content }) => content);

  test('is answered with where to ask, as a reply', async () => {
    const id = await writeTo(ALICE);

    expect(world.direct(ALICE.id)).toMatchObject([
      { content: `I answer in the server, not here. Mention me in a channel there, ${PRIVATELY}`, replyTo: id },
    ]);
  });

  test('is answered with the channel the bot has for itself, once there is one', async () => {
    await world.as(OWNER).run('init');
    const channelId = await world.services.lucy.channelIn(world.guild.id);

    await writeTo(ALICE);
    await writeTo(OWNER, 'Done! What now?');

    const there = `I answer in the server, not here. Write to me in <#${channelId}>, ${PRIVATELY}`;
    expect(told(ALICE)).toEqual([there]);
    expect(told(OWNER)).toEqual([there]);
  });

  test('is answered for somebody who is let in by a role, which Discord does not send along', async () => {
    await writeTo(BOB);
    expect(told(BOB)).toEqual([]);

    const staff = { kind: 'role', id: world.staffRole.id, guildId: world.guild.id } as const;
    await world.services.access.save(OWNER.id, staff, { level: 'member' });
    await writeTo(BOB);

    expect(told(BOB)).toHaveLength(1);
  });

  test('gets no response from anybody who may not ask: a stranger, whoever is blocked or has left', async () => {
    await writeTo(STRANGER);
    await world.services.access.save(OWNER.id, { kind: 'user', id: ALICE.id }, { level: 'blocked' });
    await writeTo(ALICE);
    await world.services.access.save(OWNER.id, { kind: 'user', id: BOB.id }, { level: 'admin' });
    world.server.leave(BOB);
    await writeTo(BOB);

    expect([STRANGER, ALICE, BOB].flatMap(told)).toEqual([]);
  });

  test('is not stored, also not that it was deleted, and no model sees it', async () => {
    const { store } = world.services;
    const [stored, deleted] = [vi.spyOn(store, 'upsert'), vi.spyOn(store, 'delete')];

    const id = await writeTo(ALICE, 'My blood type is AB.');
    await world.bot.emit('MESSAGE_DELETE', { id, channel_id: world.server.directChannel(ALICE.id) });

    expect(stored).not.toHaveBeenCalled();
    expect(deleted).not.toHaveBeenCalled();
    expect(world.model.requests).toEqual([]);
  });

  test('is nothing to ask Discord about when the bot has written it itself', async () => {
    await writeTo(ALICE);
    const [{ id }] = world.direct(ALICE.id);
    const lookedUp = vi.spyOn(world.client.members, 'fetch');

    await world.echo(id);

    expect(lookedUp).not.toHaveBeenCalled();
    expect(world.direct(ALICE.id)).toHaveLength(1);
  });

  test('gets no response when Discord does not say who somebody is, and the log says so', async () => {
    const warned = vi.spyOn(world.client.logger, 'warn').mockImplementation((): void => undefined);
    vi.spyOn(world.client.members, 'fetch').mockRejectedValue(new Error('Discord is away'));

    await writeTo(ALICE);

    expect(told(ALICE)).toEqual([]);
    expect(warned).toHaveBeenCalledWith(expect.stringContaining(`who Discord user ${ALICE.id} is`), expect.any(Error));
  });
});
