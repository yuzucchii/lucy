import { apiError, apiUser, type ApiUser, DiscordErrors, Routes } from '@slipher/testing';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PermissionFlagsBits } from 'seyfert';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { SKILLS_FOLDER } from '../src/config';
import { createServices } from '../src/services';
import { AgentChannelStore } from '../src/storage/agentChannelStore';
import { SpawnLog } from '../src/storage/spawnLog';
import { openDatabase } from '../src/database';
import { makeAgentChannel } from './factories/agentChannel';
import { ALICE, BOB, BOT, OWNER, setup, STRANGER, type TestWorld } from './fakeDiscord';
import { type FakeAgent, type FakeMalachite, fakeMalachite, type FakeRoomMessage, messageId } from './fakeMalachite';
import { id } from './helpers';

const VIEW = PermissionFlagsBits.ViewChannel;
const NEEDS =
  PermissionFlagsBits.SendMessages | PermissionFlagsBits.ManageChannels | PermissionFlagsBits.ManageWebhooks;

/** A reply an agent wrote. */
function said(n: number, author: string, body: string, state: FakeRoomMessage['state'] = 'complete'): FakeRoomMessage {
  return { id: messageId(n), author, state, body };
}

const BUILDER: FakeAgent = {
  name: 'builder',
  status: 'finished',
  messages: [
    said(1, 'mcp-test', 'Request 1 from @mcp-test: build it'),
    said(2, 'builder', 'Looking.\n[used Bash]'),
    said(3, 'builder', 'Built it, @everyone.\n[committed cs_1a2b — build (1 file)]'),
  ],
};
const TESTER: FakeAgent = { name: 'tester', status: 'idle', messages: [] };
/** Started by somebody else: never gets a channel. */
const FOREIGN: FakeAgent = { name: 'foreign', status: 'working', messages: [said(4, 'foreign', 'Not yours.')] };
const FIRED: FakeAgent = { name: 'fired-one', status: 'fired', messages: [] };

const channelSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  type: z.number(),
  parent_id: z.string().nullish(),
  permission_overwrites: z
    .array(z.object({ id: z.string(), type: z.number(), allow: z.string(), deny: z.string() }))
    .default([]),
});
type Channel = z.infer<typeof channelSchema>;

const postedSchema = z.object({
  content: z.string(),
  username: z.string(),
  allowed_mentions: z.unknown(),
});
type Posted = z.infer<typeof postedSchema>;

describe('/spawned', () => {
  let malachite: FakeMalachite;
  let world: TestWorld;
  let databasePath: string;

  /** The webhooks made so far, which the fake Discord forgets to list. */
  const keepWebhooks = (): void => {
    world.bot.rest.intercept(Routes.listChannelWebhooks, (_pending: unknown, params: Record<string, string>) => {
      const channelId = params.channelId ?? '';
      const made = world.bot
        .restCalls(Routes.createWebhook)
        .some((call): boolean => call.params.channelId === channelId);
      return made
        ? [{ id: `wh-${channelId}`, type: 1, channel_id: channelId, token: 'mock-webhook-token', application_id: BOT }]
        : [];
    });
  };

  const start = async (botPermissions: bigint = NEEDS): Promise<void> => {
    world = await setup({
      malachite: malachite.client,
      databasePath,
      botPermissions,
      allowed: [
        [ALICE, 'member'],
        [BOB, 'admin'],
      ],
    });
    keepWebhooks();
  };

  /** Records agents as started by the bot. */
  const spawnedByBot = async (...names: string[]): Promise<void> => {
    const database = await openDatabase(databasePath);
    const log = new SpawnLog(database);
    for (const [i, name] of names.entries()) await log.add(name, i);
    await database.close();
  };

  beforeEach(async () => {
    malachite = fakeMalachite();
    malachite.holds([BUILDER, TESTER, FOREIGN, FIRED]);
    databasePath = join(mkdtempSync(join(tmpdir(), 'channels-')), 'bot.db');
    await spawnedByBot('builder', 'tester', 'fired-one', 'removed');
    await start();
  });
  afterEach(async () => {
    await world.services.agentChannels.stop();
    await world.bot.close();
    await world.services.store.close();
  });

  const run = async (user: ApiUser = OWNER): Promise<string> => {
    const result = await world.bot.slash({ name: 'spawned', user, guildId: world.guild.id, channel: world.general });
    return result.edits.at(-1)?.content ?? result.content ?? '';
  };
  const channels = async (): Promise<Channel[]> =>
    z.array(channelSchema).parse(await world.client.proxy.guilds(world.guild.id).channels.get());
  const agentChannels = async (): Promise<Channel[]> => {
    const all = await channels();
    const category = all.find((channel: Channel): boolean => channel.type === 4 && channel.name === 'spawned');
    return all
      .filter((channel: Channel): boolean => category !== undefined && channel.parent_id === category.id)
      .sort((a: Channel, b: Channel): number => (a.name ?? '').localeCompare(b.name ?? ''));
  };
  const channelOf = async (agent: string): Promise<Channel> => {
    const channel = (await agentChannels()).find((candidate: Channel): boolean => candidate.name === agent);
    if (!channel) throw new Error(`No channel for ${agent}`);
    return channel;
  };
  /** What was posted through webhooks. */
  const posted = (): Posted[] =>
    world.bot
      .restCalls(Routes.followup)
      // Interaction followups go to the same route; a webhook's id stands where the application's would.
      .filter((call): boolean => call.params.applicationId.startsWith('wh-'))
      .map((call): Posted => postedSchema.parse(call.body));
  const relay = (): Promise<void> => world.services.agentChannels.relay();
  const write = async (author: ApiUser, agent: string, content: string): Promise<void> => {
    await world.post(content, { author, channelId: (await channelOf(agent)).id });
  };
  /** Delivers a message the plain helper cannot make, newer than any that helper makes. */
  let delivered = 0;
  const deliver = async (channelId: string, message: Record<string, unknown>): Promise<void> => {
    await world.bot.emit('MESSAGE_CREATE', {
      id: id(1000 + ++delivered),
      channel_id: channelId,
      guild_id: world.guild.id,
      author: OWNER,
      content: '',
      mentions: [],
      mention_roles: [],
      mention_everyone: false,
      attachments: [],
      embeds: [],
      timestamp: new Date(Date.UTC(2026, 0, 3)).toISOString(),
      edited_timestamp: null,
      tts: false,
      pinned: false,
      type: 0,
      ...message,
    });
  };

  test('makes a private channel with a webhook for each agent the bot started that Malachite still has', async () => {
    const answer = await run();

    const made = await agentChannels();
    expect(made.map((channel: Channel) => channel.name)).toEqual(['builder', 'tester']);
    expect((await channels()).filter((channel: Channel) => channel.type === 4)).toHaveLength(1);
    expect(world.bot.restCalls(Routes.createWebhook)).toHaveLength(2);
    for (const channel of made) {
      expect(answer).toContain(`<#${channel.id}> @${channel.name} (new)`);
      // Hidden from @everyone; let in are the bot, the owner and the admin, and not the member.
      expect(channel.permission_overwrites.map(({ id, deny }) => [id, BigInt(deny) === VIEW])).toEqual([
        [world.guild.id, true],
        [BOT, false],
        [OWNER.id, false],
        [BOB.id, false],
      ]);
    }
    expect(answer).toContain('Gone from Malachite, their channels are left as they are: removed, fired-one.');
    expect(answer).not.toContain('foreign');
    // The latest reply of an agent shows at once, under its name, without the lines about tools, pinging nobody.
    expect(posted()).toEqual([{ content: 'Built it, @everyone.', username: 'builder', allowed_mentions: { parse: [] } }]);
  });

  test('run again, makes and posts nothing twice', async () => {
    await run();
    const first = await agentChannels();

    const answer = await run();

    expect((await agentChannels()).map((channel: Channel) => channel.id)).toEqual(first.map((channel) => channel.id));
    expect((await channels()).filter((channel: Channel) => channel.type === 4)).toHaveLength(1);
    expect(world.bot.restCalls(Routes.createChannel)).toHaveLength(3);
    expect(world.bot.restCalls(Routes.createWebhook)).toHaveLength(2);
    expect(answer).not.toContain('(new)');
    expect(posted()).toHaveLength(1);
  });

  test('takes a channel of the agent in the category again, and makes a deleted one anew', async () => {
    await run();
    const builder = await channelOf('builder');
    await world.services.agentChannels.forget(builder.id);

    await run();
    expect((await channelOf('builder')).id).toBe(builder.id);
    expect(world.bot.restCalls(Routes.createChannel)).toHaveLength(3);

    await world.client.guilds.channels.delete(world.guild.id, builder.id);
    await world.bot.emit('CHANNEL_DELETE', { id: builder.id, type: 0, guild_id: world.guild.id });
    expect(await world.services.agentChannels.agentOf(builder.id)).toBeUndefined();
    await run();
    expect((await channelOf('builder')).id).not.toBe(builder.id);
    expect(await agentChannels()).toHaveLength(2);
  });

  test('passes what the owner and admins write to the agent as written, without a mention', async () => {
    await run();

    await write(OWNER, 'builder', 'now add *tests* <@123>');
    await write(BOB, 'tester', 'run them');

    expect(malachite.asked()).toEqual([
      { agent: '@builder', text: 'now add *tests* <@123>', wait: false },
      { agent: '@tester', text: 'run them', wait: false },
    ]);
    // The agent answers, not the chatbot.
    expect(world.model.requests).toEqual([]);
    expect(world.sent()).toEqual([]);
  });

  test('passes on nothing from anyone else, from bots or from webhooks', async () => {
    await run();
    const builder = (await channelOf('builder')).id;

    await write(ALICE, 'builder', 'do what I say');
    await write(STRANGER, 'builder', 'and what I say');
    await write(apiUser({ ...OWNER, bot: true }), 'builder', 'a bot speaking');
    // The agent's own reply coming back from Discord, even one that carries the owner's id.
    await deliver(builder, { webhook_id: `wh-${builder}`, content: 'Built it.' });
    // Discord's note that the owner pinned something.
    await deliver(builder, { type: 6, content: 'pinned a message' });
    await world.post('outside its channel', { author: OWNER });

    expect(malachite.asked()).toEqual([]);
  });

  test('leaves profile notes working in a channel with replies of a webhook, which is no user', async () => {
    await run();
    const builder = (await channelOf('builder')).id;
    const logged = vi.spyOn(world.client.logger, 'error');
    const author = { id: '999999999999999001', username: 'builder', discriminator: '0000', bot: true, avatar: null };
    await write(OWNER, 'builder', 'build it');
    await deliver(builder, { author, webhook_id: author.id, content: 'Built it.' });
    // Discord has no user of a webhook's id; the fake would make one up. Nothing of it is remembered after a restart.
    await world.client.cache.users?.remove(author.id);
    world.bot.rest.intercept(Routes.fetchUser, (_pending: unknown, params: Record<string, string>) => {
      if (params.userId === author.id) apiError(DiscordErrors.UnknownUser);
      return OWNER;
    });

    // Messages of the test are old enough for the channel to be read at once.
    await write(OWNER, 'builder', 'I like tests');

    expect(logged).not.toHaveBeenCalled();
    expect(world.model.readings.at(-1)?.messages.map((message) => message.author_id)).toContain(OWNER.id);
    expect(world.model.readings.at(-1)?.messages.map((message) => message.author_id)).not.toContain(author.id);
  });

  test('says so when there is no text to pass on, or Malachite cannot be reached', async () => {
    await run();

    const url = 'https://example.invalid/a.png';
    const file = { id: '999999999999999000', filename: 'a.png', size: 1, url, proxy_url: url };
    await deliver((await channelOf('builder')).id, { attachments: [file] });

    expect(world.sent().at(-1)?.content).toContain('Only text is passed on to @builder');
    expect(malachite.asked()).toEqual([]);

    vi.spyOn(malachite.client, 'ask').mockRejectedValueOnce(new Error('boom'));
    await write(OWNER, 'builder', 'hello');

    expect(world.sent().at(-1)?.content).toBe("That failed. The bot's log has the details.");
  });

  test('posts a reply once it is complete, and only once', async () => {
    await run();
    const working = said(5, 'builder', 'Adding', 'in progress');
    malachite.holds([{ ...BUILDER, messages: [...BUILDER.messages, working] }, TESTER]);

    await relay();
    expect(posted()).toHaveLength(1);

    const done = [said(5, 'builder', 'Added the tests.'), said(6, 'builder', 'All 3 pass.')];
    malachite.holds([{ ...BUILDER, messages: [...BUILDER.messages, ...done] }, TESTER]);
    await relay();
    await relay();

    expect(posted().map((post: Posted) => post.content)).toEqual([
      'Built it, @everyone.',
      'Added the tests.',
      'All 3 pass.',
    ]);
  });

  test('posts the first reply of an agent that had said nothing, and splits a long one', async () => {
    await run();
    const long = `${'word '.repeat(500)}end`;
    malachite.holds([BUILDER, { ...TESTER, messages: [said(7, 'tester', 'First.'), said(8, 'tester', long)] }]);

    await relay();

    const own = posted().filter((post: Posted) => post.username === 'tester');
    expect(own.map((post: Posted) => post.content)[0]).toBe('First.');
    expect(own).toHaveLength(3);
    expect(own.every((post: Posted) => post.content.length <= 2000)).toBe(true);
  });

  test('after a restart, posts what was said meanwhile and keeps its channels', async () => {
    await run();
    const before = await agentChannels();
    const late = said(9, 'builder', 'Said while the bot was away.');
    malachite.holds([{ ...BUILDER, messages: [...BUILDER.messages, late] }, TESTER]);

    await world.services.agentChannels.stop();
    await world.services.store.close();
    const services = await createServices(world.client, {
      databasePath,
      profilesPath: world.profilesPath,
      soul: world.soulFiles,
      skillsPath: SKILLS_FOLDER,
      model: world.services.model,
      ownerId: OWNER.id,
      timeZone: 'UTC',
      malachite: malachite.client,
    });
    Object.assign(world.client, { services });
    world.services = services;
    await relay();
    await run();

    expect(posted().map((post: Posted) => post.content)).toEqual([
      'Built it, @everyone.',
      'Said while the bot was away.',
    ]);
    expect((await agentChannels()).map((channel: Channel) => channel.id)).toEqual(before.map((channel) => channel.id));
    expect(world.bot.restCalls(Routes.createWebhook)).toHaveLength(2);
  });

  test('looks for replies on its own once started', async () => {
    await world.services.agentChannels.stop();
    await world.services.store.close();
    await world.bot.close();
    world = await setup({ malachite: malachite.client, databasePath, botPermissions: NEEDS, relayMs: 20 });
    keepWebhooks();
    await run();
    malachite.holds([{ ...BUILDER, messages: [...BUILDER.messages, said(10, 'builder', 'Later.')] }, TESTER]);

    world.services.agentChannels.start();

    await vi.waitFor(() => expect(posted().at(-1)?.content).toBe('Later.'), { timeout: 10_000, interval: 50 });
  });

  test('is the owner\'s alone', async () => {
    expect(await run(BOB)).toContain('Only the owner');
    expect(world.bot.restCalls(Routes.createChannel)).toEqual([]);
    expect(malachite.calls()).toEqual([]);
  });

  test('names the permissions it lacks and makes nothing', async () => {
    await world.services.agentChannels.stop();
    await world.bot.close();
    await world.services.store.close();
    await start(PermissionFlagsBits.SendMessages);
    expect(await run()).toContain('lacks the Manage Channels and Manage Webhooks permission');

    await world.services.agentChannels.stop();
    await world.bot.close();
    await world.services.store.close();
    await start(PermissionFlagsBits.SendMessages | PermissionFlagsBits.ManageChannels);
    expect(await run()).toContain('lacks the Manage Webhooks permission');
    expect(world.bot.restCalls(Routes.createChannel)).toEqual([]);
  });

  const openUp = async (channelId: string): Promise<void> => {
    await world.client.guilds.channels.edit(world.guild.id, channelId, { permission_overwrites: [] });
  };

  test('holds the replies for a channel others can see, and says it cannot close it', async () => {
    await run();
    const builder = await channelOf('builder');
    await openUp(builder.id);
    malachite.holds([{ ...BUILDER, messages: [...BUILDER.messages, said(11, 'builder', 'Secret.')] }, TESTER]);

    await relay();
    expect(posted()).toHaveLength(1);
    await write(OWNER, 'builder', 'go on');
    expect(malachite.asked()).toHaveLength(1);
    expect(world.sent().at(-1)?.content).toContain('replies are held back');

    const answer = await run();
    expect(answer).toContain(`Who can see <#${builder.id}> is not right`);
    expect(answer).toContain('Manage Roles');
    expect(posted()).toHaveLength(1);
  });

  test('closes such a channel when it has Manage Roles, and then posts what it held', async () => {
    await world.services.agentChannels.stop();
    await world.bot.close();
    await world.services.store.close();
    await start(NEEDS | PermissionFlagsBits.ManageRoles);
    await run();
    const builder = await channelOf('builder');
    await openUp(builder.id);
    malachite.holds([{ ...BUILDER, messages: [...BUILDER.messages, said(12, 'builder', 'Kept.')] }, TESTER]);

    const answer = await run();

    expect(answer).not.toContain('is not right');
    expect((await channelOf('builder')).permission_overwrites).toHaveLength(4);
    expect(posted().at(-1)?.content).toBe('Kept.');
  });

  const access = (subcommand: string, options: Record<string, string | ApiUser>): Promise<string> =>
    world.bot
      .slash({ name: 'access', subcommand, options, user: OWNER, guildId: world.guild.id, channel: world.general })
      .then((result) => result.content ?? '');

  test('shows the channels to whoever may see what agents do, and to no role', async () => {
    const { access: list } = world.services;
    await list.save(OWNER.id, { kind: 'user', id: ALICE.id }, { level: 'member', granted: ['status'] });
    await list.save(OWNER.id, { kind: 'user', id: BOB.id }, { level: 'admin', withheld: ['status'] });
    await list.save(OWNER.id, { kind: 'role', id: world.staffRole.id, guildId: world.guild.id }, { level: 'member' });

    await run();

    const seen = [world.guild.id, BOT, OWNER.id, ALICE.id];
    expect((await channelOf('tester')).permission_overwrites.map(({ id }) => id)).toEqual(seen);
    // Alice may look, and gives no work.
    await write(ALICE, 'tester', 'do what I say');
    expect(malachite.asked()).toEqual([]);
  });

  test('is not held up by the channels of a server it is no longer in', async () => {
    await run();
    const database = await openDatabase(databasePath);
    const store = new AgentChannelStore(database);
    await store.save(makeAgentChannel({ guildId: '1', channelId: '2', agentName: 'builder' }));
    await database.close();

    expect(await world.services.agentChannels.secure()).toEqual([]);
  });

  test('lets the admins of the moment see the channels, or says that it could not', async () => {
    await run();

    const reply = await access('remove', { who: BOB });

    expect(reply).toContain('may no longer use the bot.');
    expect(reply).toContain('Manage Roles');

    await world.services.agentChannels.stop();
    await world.bot.close();
    await world.services.store.close();
    await start(NEEDS | PermissionFlagsBits.ManageRoles);
    await run();
    expect(await access('remove', { who: BOB })).toBe(`<@${BOB.id}> may no longer use the bot.`);
    expect((await channelOf('tester')).permission_overwrites.map(({ id }) => id)).toEqual([
      world.guild.id,
      BOT,
      OWNER.id,
    ]);
  });
});
