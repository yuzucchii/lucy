import { type ApiUser, apiUser, Routes } from '@slipher/testing';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PermissionFlagsBits } from 'seyfert';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { openDatabase } from '../src/database';
import { getProfileCursorCount } from '../src/models/profileCursor';
import type { Detail } from '../src/profiles/detail';
import { ALICE, BOB, BOT, type Material, OWNER, setup, STRANGER, type TestWorld } from './fakeDiscord';
import { id } from './helpers';

const VIEW = PermissionFlagsBits.ViewChannel;
const NEEDS = PermissionFlagsBits.SendMessages | PermissionFlagsBits.ManageChannels;

const channelSchema = z.object({
  id: z.string(),
  name: z.string().optional(),
  type: z.number(),
  permission_overwrites: z
    .array(z.object({ id: z.string(), type: z.number(), allow: z.string(), deny: z.string() }))
    .default([]),
});
type Channel = z.infer<typeof channelSchema>;

const stop = async (world: TestWorld): Promise<void> => {
  await world.bot.close();
  await world.services.store.close();
};

const slash = async (
  world: TestWorld,
  user: ApiUser,
  name: string,
  options?: Record<string, string | ApiUser>,
  subcommand?: string,
): Promise<string> => {
  const result = await world.bot.slash({
    name,
    subcommand,
    options,
    user,
    guildId: world.guild.id,
    channel: world.general,
  });
  return result.edits.at(-1)?.content ?? result.content ?? '';
};

const channels = async (world: TestWorld): Promise<Channel[]> =>
  z.array(channelSchema).parse(await world.client.proxy.guilds(world.guild.id).channels.get());

/** Runs `/init` as the owner and gives the channel it answers with. */
const init = async (world: TestWorld): Promise<Channel> => {
  const answer = await slash(world, OWNER, 'init');
  const channelId = /<#(\d+)>/.exec(answer)?.[1];
  const channel = (await channels(world)).find((candidate: Channel): boolean => candidate.id === channelId);
  if (!channel) throw new Error(`/init made no channel: ${answer}`);
  return channel;
};

describe('/init', () => {
  let world: TestWorld;

  const start = async (botPermissions: bigint = NEEDS): Promise<void> => {
    world = await setup({ botPermissions });
  };
  const made = (): number => world.bot.restCalls(Routes.createChannel).length;
  /** What the bot has said since `/init` had it introduce itself, which is the first thing it says. */
  const saidSince = (): string[] => {
    const [first, ...since] = world.sent().map(({ content }) => content);
    expect(first).toContain("Hi, I'm helper.");
    return since;
  };
  const viewers = (channel: Channel): string[] =>
    channel.permission_overwrites
      .filter(({ allow }) => (BigInt(allow) & VIEW) !== 0n)
      .map((overwrite) => overwrite.id)
      .sort();
  /** Delivers a message the plain helper cannot make. */
  const deliver = async (channelId: string, message: Record<string, unknown>): Promise<void> => {
    await world.bot.emit('MESSAGE_CREATE', {
      id: id(1000),
      channel_id: channelId,
      guild_id: world.guild.id,
      author: OWNER,
      content: 'hello',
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

  beforeEach(() => start());
  afterEach(() => stop(world));

  test('makes a channel lucy that only the allowed and the bot see', async () => {
    const channel = await init(world);

    expect(channel).toMatchObject({ name: 'lucy', type: 0 });
    expect(viewers(channel)).toEqual([BOT, ALICE.id, BOB.id, OWNER.id].sort());
    const everyone = channel.permission_overwrites.find((overwrite) => overwrite.id === world.guild.id);
    expect(BigInt(everyone?.deny ?? 0) & VIEW).toBe(VIEW);
  });

  test('run again, makes nothing twice, also after the channel was renamed', async () => {
    const first = await init(world);
    await world.client.guilds.channels.edit(world.guild.id, first.id, { name: 'talk' });

    const answer = await slash(world, OWNER, 'init');

    expect(answer).toContain(`<#${first.id}> is there already`);
    expect(made()).toBe(1);
    await world.post('still here?', { channelId: first.id });
    expect(saidSince()).toHaveLength(1);
  });

  test('makes a deleted channel anew', async () => {
    const first = await init(world);
    await world.client.guilds.channels.delete(world.guild.id, first.id);
    await world.bot.emit('CHANNEL_DELETE', { id: first.id, type: 0, guild_id: world.guild.id });

    expect(await world.services.lucy.isLucy(first.id)).toBe(false);
    expect((await init(world)).id).not.toBe(first.id);
    expect(made()).toBe(2);
  });

  test('is for the owner alone', async () => {
    expect(await slash(world, BOB, 'init')).toContain('Only the owner');
    expect(made()).toBe(0);
  });

  test('names the permission the bot lacks', async () => {
    await stop(world);
    await start(0n);

    expect(await slash(world, OWNER, 'init')).toContain('lacks the Manage Channels and Send Messages permission');
    expect(made()).toBe(0);
  });

  test('has the bot answer without a mention there, and only there', async () => {
    const lucy = await init(world);
    world.model.state.answer = 'Hello.';

    await world.post('hi', { channelId: lucy.id });
    await world.post('hi', { channelId: lucy.id, author: OWNER });
    expect(saidSince()).toEqual(['Hello.', 'Hello.']);

    await world.post('hi');
    expect(saidSince()).toHaveLength(2);
    await world.post('hi', { mention: true });
    expect(saidSince()).toHaveLength(3);
  });

  test('takes no channel for its own because it is called lucy', async () => {
    // Made by somebody else.
    const other = await world.client.guilds.channels.create(world.guild.id, { name: 'lucy', type: 0 });

    expect((await init(world)).id).not.toBe(other.id);
    await world.post('hi', { channelId: other.id });
    expect(saidSince()).toEqual([]);
  });

  test('gives no answer to unlisted people, bots, webhooks or notes of Discord', async () => {
    const lucy = await init(world);

    await world.post('answer me', { channelId: lucy.id, author: STRANGER });
    await world.post('beep', { channelId: lucy.id, author: apiUser({ ...ALICE, bot: true }) });
    await deliver(lucy.id, { webhook_id: '999999999999999001' });
    // Discord's note that somebody pinned something.
    await deliver(lucy.id, { id: id(1001), type: 6 });

    expect(saidSince()).toEqual([]);
    expect(world.model.requests).toEqual([]);
  });

  test('gives each person one answer at a time, and none to whoever lost access while waiting', async () => {
    const lucy = await init(world);
    const held = world.model.hold();
    const queued = vi.spyOn(world.services.lucy.turns, 'take');

    const first = world.post('one', { channelId: lucy.id, author: BOB });
    await held.reached;
    const others = world.post('and me?', { channelId: lucy.id });
    await vi.waitFor(() => expect(world.model.requests).toHaveLength(2));
    const second = world.post('two', { channelId: lucy.id, author: BOB });
    await vi.waitFor(() => expect(queued).toHaveBeenCalledTimes(3));
    await world.services.access.remove(OWNER.id, { kind: 'user', id: BOB.id });
    held.release();
    await Promise.all([first, others, second]);

    // The introduction replies to nobody, and the answer is Alice's.
    expect(world.shown(lucy.id).map(({ replyTo }) => replyTo)).toEqual([undefined, await others]);
    expect(world.model.requests).toHaveLength(2);
  });

  test('queues what a person asks in the channel, and nothing they ask elsewhere behind it', async () => {
    const lucy = await init(world);
    world.model.state.answer = 'Hello.';
    const held = world.model.hold('Hello.');

    const first = world.post('one', { channelId: lucy.id });
    await held.reached;
    const secondId = '1400000000000000002';
    const second = world.post('two', { channelId: lucy.id, id: secondId });
    await vi.waitFor(() => expect(world.reactions(secondId)).toEqual(['⏳']));
    const elsewhere = world.post('three', { mention: true });
    await vi.waitFor(() => expect(world.model.requests).toHaveLength(2));
    expect(world.model.prompts[1]).toMatch(/three$/);
    held.release();
    await Promise.all([first, second, elsewhere]);

    expect(world.model.prompts[2]).toMatch(/two$/);
  });

  test('says when who sees the channel cannot be changed', async () => {
    const lucy = await init(world);

    const added = await slash(world, OWNER, 'access', { who: STRANGER, level: 'member' }, 'add');

    expect(added).toContain(`Who can see <#${lucy.id}> has not changed`);
    expect(await slash(world, OWNER, 'init')).toContain('Manage Roles');
  });

  test('keeps who sees the channel as the list says, with Manage Roles', async () => {
    await stop(world);
    await start(NEEDS | PermissionFlagsBits.ManageRoles);
    const lucy = await init(world);
    const seen = async (): Promise<string[]> =>
      viewers((await channels(world)).find((channel: Channel): boolean => channel.id === lucy.id) ?? lucy);

    await slash(world, OWNER, 'access', { who: STRANGER, level: 'member' }, 'add');
    expect(await seen()).toContain(STRANGER.id);
    await slash(world, OWNER, 'access', { who: STRANGER }, 'remove');
    expect(await seen()).not.toContain(STRANGER.id);
  });
});

describe('profiles switched off', () => {
  const noteEverything = (world: TestWorld): void => {
    world.model.state.note = ({ messages }: Material) =>
      messages.map(({ author_id, message_id, text }) => ({ author_id, message_id, category: 'interest', text }));
  };

  test('writes none', async () => {
    const world = await setup({ profilesOn: false });
    noteEverything(world);

    await world.post('I collect stamps', { author: BOB });
    await world.post('I play chess', { author: STRANGER });

    expect(world.model.readings).toEqual([]);
    expect(existsSync(join(world.profilesPath, `${BOB.id}.md`))).toBe(false);
    expect(existsSync(join(world.profilesPath, `${STRANGER.id}.md`))).toBe(false);
    await stop(world);
  });

  test.each([true, false])('uses what is on file only when on (on: %s)', async (profilesOn) => {
    const world = await setup({ profilesOn });
    const noted: Detail = {
      category: 'interest',
      text: 'Collects stamps',
      guildId: world.guild.id,
      channelId: world.general.id,
      messageId: id(1),
      date: '2026-01-01',
    };
    await world.services.profiles.add(BOB.id, [noted], async (): Promise<boolean> => true);
    const read = vi.spyOn(world.services.profiles, 'read');

    await world.post(`what do you know about <@${BOB.id}>?`, { mention: true });

    expect(world.model.prompts.at(-1)?.includes('Collects stamps')).toBe(profilesOn);
    expect(read.mock.calls.length > 0).toBe(profilesOn);
    await stop(world);
  });

  test('still shows a person their file, saying that it is not used', async () => {
    const world = await setup({ profilesOn: false });

    const answer = await slash(world, BOB, 'profile', undefined, 'view');

    expect(answer).toContain('Profiles are switched off on this bot');
    expect(answer).toContain('Nothing is noted about you.');
    await stop(world);
  });

  test('forgets how far the channels were read, so that what is written meanwhile is not read later', async () => {
    const databasePath = join(mkdtempSync(join(tmpdir(), 'off-')), 'bot.db');
    const cursors = async (): Promise<number> => {
      const database = await openDatabase(databasePath);
      const count = await database.run(getProfileCursorCount);
      await database.close();
      return count;
    };
    const on = await setup({ databasePath });
    await on.post('hello', { author: BOB });
    await stop(on);
    expect(await cursors()).toBe(1);

    await stop(await setup({ databasePath, profilesOn: false }));

    expect(await cursors()).toBe(0);
  });
});
