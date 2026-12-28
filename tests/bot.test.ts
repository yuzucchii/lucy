import { Routes } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { ALICE, BOB, setup } from './fakeDiscord';
import { id } from './helpers';

describe('the bot on a fake Discord', () => {
  let world: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    world = await setup();
  });
  afterEach(async () => {
    await world.bot.close();
    await world.services.store.close();
  });

  test('stores messages but stays quiet until it is addressed', async () => {
    const messageId = await world.post('lunch at noon?');
    expect((await world.services.store.get(messageId))?.content).toBe('lunch at noon?');
    expect(world.sent()).toEqual([]);
    expect(world.model.prompts).toEqual([]);
  });

  test('on a mention reads older history and replies with the exact message', async () => {
    world.model.state.wanted = 'wifi';
    await world.post('can you find the message about the wfi pasword?', { mention: true });

    const [reply] = world.sent();
    expect(reply?.content).toContain('> The wifi password for the office is *correct-horse*');
    expect(reply?.content).toContain('**bob**');
    expect(reply?.content).toContain(`https://discord.com/channels/${world.guild.id}/${world.general.id}/${id(1)}`);
    expect(reply?.allowed_mentions).toEqual({ parse: [], replied_user: true });
  });

  test('never pings and splits long answers', async () => {
    world.model.state.answer = `@everyone <@&123> ${'very long answer\n'.repeat(400)}`;
    await world.post('talk a lot', { mention: true });

    const replies = world.sent();
    expect(replies.length).toBeGreaterThan(1);
    for (const reply of replies) {
      expect(reply.content.length).toBeLessThanOrEqual(2000);
      expect(reply.allowed_mentions).toMatchObject({ parse: [] });
    }
  });

  test('keeps private channels away from people who cannot see them', async () => {
    await world.post('the merger announcement is on Monday', {
      author: BOB,
      channelId: world.staff.id,
      roles: [world.staffRole.id],
    });
    world.model.state.wanted = 'merger';

    await world.post('when is the merger announcement?', { mention: true });
    expect(world.model.prompts.at(-1)).not.toContain('on Monday');
    expect(world.sent().at(-1)?.content).toBe('I did not find it.');

    await world.post('when is the merger announcement?', {
      author: BOB,
      roles: [world.staffRole.id],
      mention: true,
    });
    expect(world.sent().at(-1)?.content).toContain('> the merger announcement is on Monday');
  });

  test('shows a private thread only to its members', async () => {
    await world.post('the surprise party is in room nine', { author: BOB, channelId: world.privateThread.id });
    world.model.state.wanted = 'surprise';

    await world.post('where is the surprise party?', { mention: true });
    expect(world.sent().at(-1)?.content).toBe('I did not find it.');

    await world.post('where is the surprise party?', { author: BOB, mention: true });
    expect(world.sent().at(-1)?.content).toContain('> the surprise party is in room nine');
  });

  test('follows edits and deletions', async () => {
    const messageId = await world.post('the party is on saturday');
    await world.bot.emit('MESSAGE_UPDATE', {
      id: messageId,
      channel_id: world.general.id,
      guild_id: world.guild.id,
      author: ALICE,
      content: 'the party is cancelled',
      mentions: [],
      attachments: [],
      embeds: [],
      timestamp: new Date(Date.UTC(2026, 0, 2)).toISOString(),
      edited_timestamp: new Date(Date.UTC(2026, 0, 3)).toISOString(),
      type: 0,
    });
    expect((await world.services.store.get(messageId))?.content).toBe('the party is cancelled');

    await world.bot.emit('MESSAGE_DELETE', { id: messageId, channel_id: world.general.id, guild_id: world.guild.id });
    expect(await world.services.store.get(messageId)).toBeUndefined();

    const others = [await world.post('one'), await world.post('two')];
    await world.bot.emit('MESSAGE_DELETE_BULK', { ids: others, channel_id: world.general.id, guild_id: world.guild.id });
    expect(await Promise.all(others.map((other: string) => world.services.store.get(other)))).toEqual([
      undefined,
      undefined,
    ]);
  });

  test('answers /ask from the same history', async () => {
    world.model.state.wanted = 'wifi';
    const result = await world.bot.slash({
      name: 'ask',
      options: { question: 'wifi password', private: true },
      guildId: world.guild.id,
      channel: world.general,
      user: ALICE,
    });

    expect(result.content).toContain('> The wifi password for the office is *correct-horse*');
  });

  test('does not ask the model a question that is out of bounds', async () => {
    await world.bot.close();
    await world.services.store.close();
    world = await setup({ validateOptions: false });
    const result = await world.bot.slash({
      name: 'ask',
      options: { question: 'x'.repeat(2001) },
      guildId: world.guild.id,
      channel: world.general,
      user: ALICE,
    });

    expect(result.content).toContain('at most 2000');
    expect(result.ephemeral).toBe(true);
    expect(world.model.prompts).toEqual([]);
  });

  test('puts the reactions the model wants on the message, with a text or without one', async () => {
    world = await setup({ botPermissions: 1n << 6n });
    world.model.state.answer = '[react 🎉] Well done.';
    const cheered = await world.post('I did it', { mention: true });
    expect(world.reactions(cheered)).toEqual(['🎉']);
    expect(world.sent().map(({ content }) => content)).toEqual(['Well done.']);

    world.model.state.answer = '[react 👍]';
    const night = await world.post('good night', { mention: true });
    expect(world.reactions(night)).toEqual(['👍']);
    expect(world.sent()).toHaveLength(1);
  });

  test('says with the emoji what Discord does not let it say with a reaction', async () => {
    world.bot.rest.fail(Routes.addReaction, { status: 403, code: 50013, message: 'Missing Permissions' });
    world.model.state.answer = '[react 👍]';
    await world.post('good night', { mention: true });
    expect(world.sent().map(({ content }) => content)).toEqual(['👍']);

    // Next to a text it is not missed.
    world.model.state.answer = '[react 🎉] Well done.';
    await world.post('I did it', { mention: true });
    expect(world.sent().at(-1)?.content).toBe('Well done.');
  });

  test('says so when the model fails', async () => {
    world.services.model.complete = async (): Promise<never> => {
      throw Object.assign(new Error('boom'), { status: 500 });
    };
    await world.post('hello?', { mention: true });
    expect(world.sent().at(-1)?.content).toContain('Something went wrong on my side');
  });
});
