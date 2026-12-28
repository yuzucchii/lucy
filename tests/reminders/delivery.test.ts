import { DiscordErrors, Routes } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { openDatabase } from '../../src/database';
import type { Prisma } from '../../src/generated/prisma/client';
import { addReminder } from '../../src/models/reminder';
import { Retries } from '../../src/reminders/retries';
import { makeAddReminderInput } from '../factories/reminder';
import { ALICE, BOB, OWNER } from '../fakeDiscord';
import {
  DAY,
  HOUR,
  MINUTE,
  NOON,
  openTexts,
  pings,
  remind,
  type ReminderWorld,
  reminderWorld,
  takeFromAlice,
} from './reminderWorld';

const DOWN = { status: 500, message: 'Internal Server Error' };
const LATE = '-# I was offline when this was due.';

describe('a reminder that is due', () => {
  let world: ReminderWorld;
  beforeEach(async () => {
    world = await reminderWorld();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await world.close();
  });

  /** What time it is some milliseconds after noon, and what the bot does then. */
  const at = async (since: number): Promise<void> => {
    world.clock.now = NOON + since;
    await world.services.reminders.sendDue();
  };
  const inGeneral = (): string[] => world.shown(world.general.id).map(({ content }) => content);
  const direct = (): string[] => world.direct(ALICE.id).map(({ content }) => content);

  test('comes on time into its channel, once, and pings its person alone', async () => {
    await remind(world);

    await at(HOUR - 1);
    expect(inGeneral()).toEqual([]);
    await at(HOUR);
    await at(HOUR + 1);

    expect(inGeneral()).toEqual([`⏰ <@${ALICE.id}> water the plants`]);
    expect(pings(world)).toEqual([{ parse: [], users: [ALICE.id] }]);
    expect(world.shown(world.general.id)[0]?.buttons.map(({ label }) => label)).toEqual([
      'Done',
      'In 10 minutes',
      'In 1 hour',
      'Tomorrow',
    ]);
    expect(await openTexts(world)).toEqual([]);
  });

  test('pings nobody else, whatever its text holds', async () => {
    await remind(world, { text: `@everyone <@${BOB.id}> <@&${world.staffRole.id}> hi` });

    await at(HOUR);

    expect(inGeneral()).toEqual([`⏰ <@${ALICE.id}> @everyone <@${BOB.id}> <@&${world.staffRole.id}> hi`]);
    expect(pings(world)).toEqual([{ parse: [], users: [ALICE.id] }]);
  });

  test('links to the message it is about', async () => {
    const messageId = await world.post('the report is due', { author: BOB });
    await remind(world, { messageId });

    await at(HOUR);

    expect(inGeneral()).toEqual([
      `⏰ <@${ALICE.id}> water the plants\n-# [Jump to the message](https://discord.com/channels/${world.guild.id}/${world.general.id}/${messageId})`,
    ]);
  });

  test('comes as a direct message when it is private', async () => {
    await remind(world, { private: true });

    await at(HOUR);

    expect(direct()).toEqual(['⏰ water the plants']);
    expect(inGeneral()).toEqual([]);
  });

  test('comes the longest overdue first', async () => {
    await remind(world, { text: 'second', when: 'in 2 hours' });
    await remind(world, { text: 'first', when: 'in 1 hour', userId: BOB.id });

    await at(2 * HOUR);

    expect(inGeneral().map((content) => content.split('\n')[0])).toEqual([
      `⏰ <@${BOB.id}> first`,
      `⏰ <@${ALICE.id}> second`,
    ]);
  });

  test('says that it is late only after more than five minutes', async () => {
    await remind(world, { text: 'one' });
    await at(HOUR + 5 * MINUTE);
    await remind(world, { text: 'two' });
    await at(2 * HOUR + 10 * MINUTE + 1);

    expect(inGeneral()).toEqual([`⏰ <@${ALICE.id}> one`, `⏰ <@${ALICE.id}> two\n${LATE}`]);
  });

  test('shares a message when more than five come at once in one place', async () => {
    const messageId = await world.post('the report', { author: BOB });
    for (let i = 1; i <= 5; i++) await remind(world, { text: `task ${i}` });
    await remind(world, { text: 'task 6', messageId });
    await remind(world, { text: 'alone', private: true });
    await remind(world, { text: 'of Bob', userId: BOB.id });

    await at(HOUR);

    expect(inGeneral()).toEqual([
      [
        `⏰ <@${ALICE.id}> 6 reminders:`,
        ...[1, 2, 3, 4, 5].map((i) => `- task ${i}`),
        `- task 6 ([message](https://discord.com/channels/${world.guild.id}/${world.general.id}/${messageId}))`,
      ].join('\n'),
      `⏰ <@${BOB.id}> of Bob`,
    ]);
    expect(direct()).toEqual(['⏰ alone']);
  });

  test('comes by itself when five are due at once', async () => {
    for (let i = 1; i <= 5; i++) await remind(world, { text: `task ${i}` });

    await at(HOUR);

    expect(inGeneral()).toHaveLength(5);
  });

  test('puts texts that are too long for one message into a file, and offers only what loses nothing', async () => {
    for (let i = 0; i < 50; i++) await remind(world, { text: `${i} ${'x'.repeat(490)}` });

    await at(HOUR);

    const [shown] = world.shown(world.general.id);
    expect(world.shown(world.general.id)).toHaveLength(1);
    expect(shown?.content.length).toBeLessThanOrEqual(1900);
    expect(shown?.content).toContain('- 49 xxx');
    expect(shown?.files.map(({ name }) => name)).toEqual(['reminders.txt']);
    expect(shown?.buttons.map(({ label }) => label)).toEqual(['Done']);
    const file = await (await world.fetch(shown?.files[0]?.url ?? '')).text();
    expect(file).toContain(`49 ${'x'.repeat(490)}`);
  });

  describe('that repeats', () => {
    test('comes again at its next time and says when that is', async () => {
      await remind(world, { when: 'tomorrow 9:00', repeat: 'weekly' });

      await at(20 * HOUR);
      expect(inGeneral()).toEqual([
        `⏰ <@${ALICE.id}> water the plants\n-# This comes every week. Next time: <t:${Date.UTC(2027, 0, 4, 8) / 1000}:F>`,
      ]);
      expect(await world.services.reminders.list(ALICE.id)).toMatchObject([{ dueAt: Date.UTC(2027, 0, 4, 8) }]);
      await at(20 * HOUR + 7 * DAY);
      expect(inGeneral()).toHaveLength(2);
    });

    test('keeps its time of day when the clocks change', async () => {
      // In Berlin the clocks go forward on 28 March 2027.
      await remind(world, { when: '2027-03-27 9:00', repeat: 'daily' });

      world.clock.now = Date.UTC(2027, 2, 27, 8);
      await world.services.reminders.sendDue();

      expect(await world.services.reminders.list(ALICE.id)).toMatchObject([{ dueAt: Date.UTC(2027, 2, 28, 7) }]);
    });
  });

  test('comes after a restart: each of three, and one that was missed four times once', async () => {
    await remind(world, { text: 'every day', when: 'tomorrow 9:00', repeat: 'daily' });
    await remind(world, { text: 'once', when: 'in 2 days' });
    await remind(world, { text: 'alone', when: 'in 3 days', private: true });

    await world.restart(() => {
      // Thursday, 31 December, 11:00 in Berlin: it was due on Monday, Tuesday, Wednesday and today.
      world.clock.now = Date.UTC(2026, 11, 31, 10);
    });
    await world.services.reminders.sendDue();

    const next = Date.UTC(2027, 0, 1, 8);
    expect(inGeneral()).toEqual([
      `⏰ <@${ALICE.id}> every day\n-# This comes every day. Next time: <t:${next / 1000}:F>\n${LATE}`,
      `⏰ <@${ALICE.id}> once\n${LATE}`,
    ]);
    expect(direct()).toEqual([`⏰ alone\n${LATE}`]);
    expect(await world.services.reminders.list(ALICE.id)).toMatchObject([{ text: 'every day', dueAt: next }]);
  });

  describe('goes nowhere and is removed without a word', () => {
    const nothing = async (): Promise<void> => {
      await at(HOUR);
      expect(world.sent()).toEqual([]);
      expect(await openTexts(world)).toEqual([]);
    };

    test('when its person has left the server', async () => {
      await remind(world, { repeat: 'daily' });
      world.server.leave(ALICE);
      await nothing();
    });

    test('when their entry no longer gives the permission', async () => {
      await remind(world, { private: true });
      await world.services.access.save(OWNER.id, { kind: 'user', id: ALICE.id }, { level: 'member', withheld: ['reminders'] });
      await nothing();
    });

    test('when they lost the role that gave it', async () => {
      const { access } = world.services;
      await access.remove(OWNER.id, { kind: 'user', id: ALICE.id });
      const role = { kind: 'role', id: world.staffRole.id, guildId: world.guild.id } as const;
      await access.save(OWNER.id, role, { level: 'member' });
      world.server.setRoles(ALICE, [world.staffRole.id]);
      await remind(world);
      await at(HOUR);
      expect(inGeneral()).toHaveLength(1);

      await remind(world);
      world.server.setRoles(ALICE, []);
      await at(2 * HOUR);
      expect(inGeneral()).toHaveLength(1);
      expect(await openTexts(world)).toEqual([]);
    });

    test('when they removed it while the bot was asking Discord about them', async () => {
      const { id } = await remind(world);
      const { members } = world.client;
      const fetch = members.fetch.bind(members);
      vi.spyOn(members, 'fetch').mockImplementation(async (...asked) => {
        await world.services.reminders.cancel(ALICE.id, [id]);
        return fetch(...asked);
      });
      await nothing();
    });

    test('when they lost the permission while its channel refused it', async () => {
      await remind(world, { repeat: 'daily' });
      const { messages } = world.client;
      const write = messages.write.bind(messages);
      vi.spyOn(messages, 'write').mockImplementationOnce(async (...sent) => {
        await takeFromAlice(world, 'reminders');
        return write(...sent);
      });
      world.bot.rest.fail(Routes.createMessage, DiscordErrors.MissingAccess, {
        when: (_, { channelId }) => channelId === world.general.id,
      });
      await nothing();
    });
  });

  test('is removed at once, and the log says so, when Discord refuses for good to say who its person is', async () => {
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
    const { id } = await remind(world, { repeat: 'daily' });
    world.bot.rest.fail(Routes.fetchMember, DiscordErrors.MissingAccess);

    await at(HOUR);

    expect(world.sent()).toEqual([]);
    expect(await openTexts(world)).toEqual([]);
    expect(logged.mock.calls).toEqual([
      [expect.stringContaining(`Discord refuses to say who reminder ${id} is for`), expect.anything()],
    ]);
  });

  describe('comes as a direct message instead', () => {
    test('when its channel was deleted', async () => {
      await remind(world);
      await remind(world, { text: 'later', when: 'in 2 hours' });
      await at(HOUR);
      expect(inGeneral()).toHaveLength(1);
      await world.bot.emit('CHANNEL_DELETE', { id: world.general.id, guild_id: world.guild.id, type: 0 });
      world.bot.rest.fail(Routes.fetchChannel, DiscordErrors.UnknownChannel);

      await at(2 * HOUR);

      expect(direct()).toEqual(['⏰ later']);
    });

    test('when nobody told the bot that its channel was deleted', async () => {
      await remind(world);
      world.bot.rest.fail(Routes.createMessage, DiscordErrors.UnknownChannel, {
        when: (_, { channelId }) => channelId === world.general.id,
      });

      await at(HOUR);

      expect(direct()).toEqual(['⏰ water the plants']);
    });

    test('when its person can no longer read the channel', async () => {
      world.server.setRoles(ALICE, [world.staffRole.id]);
      await remind(world, { channelId: world.staff.id });
      await remind(world, { channelId: world.staff.id, text: 'later', when: 'in 2 hours' });
      await at(HOUR);
      expect(world.shown(world.staff.id)).toHaveLength(1);

      world.server.setRoles(ALICE, []);
      await at(2 * HOUR);

      expect(world.shown(world.staff.id)).toHaveLength(1);
      expect(direct()).toEqual(['⏰ later']);
    });

    test('when the bot may not write in the channel', async () => {
      await remind(world);
      world.bot.rest.fail(Routes.createMessage, DiscordErrors.MissingAccess, {
        when: (_, { channelId }) => channelId === world.general.id,
      });

      await at(HOUR);

      expect(direct()).toEqual(['⏰ water the plants']);
      expect(await openTexts(world)).toEqual([]);
    });

    test('and is removed and logged when they take none, also when it repeats', async () => {
      const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
      await remind(world, { private: true, repeat: 'daily' });
      world.server.closeDirect(ALICE);

      await at(HOUR);

      expect(world.sent()).toEqual([]);
      expect(await openTexts(world)).toEqual([]);
      expect(logged).toHaveBeenCalledWith(
        expect.stringContaining(`Discord refused the direct message to user ${ALICE.id}, so I removed reminder`),
        expect.anything(),
      );
      expect(JSON.stringify(logged.mock.calls)).not.toContain('water the plants');
    });
  });

  describe('while Discord does not take it', () => {
    test('is kept, tried again after growing pauses, and sent once it works', async () => {
      const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
      await remind(world);
      const mend = world.bot.rest.fail(Routes.createMessage, DOWN);
      const tries = (): number => world.bot.restCalls(Routes.createMessage).length;

      await at(HOUR);
      expect(tries()).toBe(1);
      await at(HOUR + 29_000);
      expect(tries()).toBe(1);
      await at(HOUR + 30_000);
      expect(tries()).toBe(2);
      await at(HOUR + 60_000);
      expect(tries()).toBe(2);
      await at(HOUR + 90_000);
      expect(tries()).toBe(3);
      expect(await openTexts(world)).toEqual(['water the plants']);
      expect(logged).toHaveBeenCalledTimes(1);

      mend();
      await at(HOUR + 10 * MINUTE);
      expect(inGeneral()).toEqual([`⏰ <@${ALICE.id}> water the plants\n${LATE}`]);
      expect(await openTexts(world)).toEqual([]);
    });

    test('is the same message for Discord when it is tried again, but not once another reminder has joined it', async () => {
      const nonceSchema = z.object({ nonce: z.string().min(1).max(25), enforce_nonce: z.literal(true) });
      for (const task of [1, 2, 3, 4, 5, 6]) await remind(world, { text: `task ${task}` });
      await remind(world, { text: 'task 7', when: 'in 62 minutes' });
      const mend = world.bot.rest.fail(Routes.createMessage, DOWN);

      await at(HOUR);
      await at(HOUR + MINUTE);
      mend();
      // The answer to an earlier try may have got lost: under its nonce Discord would give back that message.
      await at(HOUR + 5 * MINUTE);

      const [first, again, joined] = world.bot
        .restCalls(Routes.createMessage)
        .map(({ body }): string => nonceSchema.parse(body).nonce);
      expect(again).toBe(first);
      expect(joined).not.toBe(first);
      expect(inGeneral()).toEqual([expect.stringContaining('task 7')]);
    });

    test('is kept too when Discord cannot say who its person is, and holds up nobody else', async () => {
      vi.spyOn(world.client.logger, 'error').mockReturnValue();
      await remind(world);
      await remind(world, { text: 'of Bob', userId: BOB.id });
      world.bot.rest.fail(Routes.fetchMember, DOWN, { when: (_, { userId }) => userId === ALICE.id });

      await at(HOUR);

      expect(inGeneral()).toEqual([`⏰ <@${BOB.id}> of Bob`]);
      expect(await openTexts(world)).toEqual(['water the plants']);
    });

    test.each([
      ['a code that says nothing of the reminder', { status: 403, code: 40333, message: 'internal network error' }],
      ['no code', { status: 403, message: 'Forbidden' }],
    ])('is kept also when it is refused with %s, and comes once that is over', async (_, refusal) => {
      vi.spyOn(world.client.logger, 'error').mockReturnValue();
      await remind(world, { repeat: 'daily' });
      const mend = world.bot.rest.fail(Routes.createMessage, refusal);

      await at(HOUR);
      expect(await openTexts(world)).toEqual(['water the plants']);
      mend();
      await at(2 * HOUR);

      expect(inGeneral()).toEqual([expect.stringContaining('water the plants')]);
      expect(direct()).toEqual([]);
      expect(await world.services.reminders.list(ALICE.id)).toMatchObject([{ dueAt: NOON + HOUR + DAY }]);
    });

    test('does not hold up one that is due later, however many wait', async () => {
      vi.spyOn(world.client.logger, 'error').mockReturnValue();
      const here = { guildId: world.guild.id, channelId: world.general.id, messageId: null, repeat: 'none' } as const;
      const database = await openDatabase(world.databasePath);
      // As many as one look takes, of ten people.
      await database.transaction(async (db: Prisma.TransactionClient): Promise<void> => {
        for (let i = 0; i < 500; i++) {
          const userId = `81000000000000000${i % 10}`;
          await addReminder(db, makeAddReminderInput({ ...here, userId, dueAt: NOON + HOUR }));
        }
        const { id: userId } = ALICE;
        await addReminder(db, makeAddReminderInput({ ...here, userId, text: 'later', dueAt: NOON + HOUR + 10_000 }));
      });
      await database.close();
      const fail = vi.spyOn(Retries.prototype, 'fail');
      world.bot.rest.fail(Routes.fetchMember, DOWN, { when: (_, { userId }) => userId !== ALICE.id });

      await at(HOUR);
      expect(fail).toHaveBeenCalledTimes(500);
      // They wait for half a minute, and are still the first that are due.
      await at(HOUR + 10_000);

      expect(fail).toHaveBeenCalledTimes(500);
      expect(inGeneral()).toEqual([`⏰ <@${ALICE.id}> later`]);
    });

    test('is not remembered as waiting once its person has removed it', async () => {
      vi.spyOn(world.client.logger, 'error').mockReturnValue();
      const keep = vi.spyOn(Retries.prototype, 'keep');
      const { id } = await remind(world);
      const { id: other } = await remind(world, { text: 'other' });
      world.bot.rest.fail(Routes.createMessage, DOWN);
      await at(HOUR);

      await world.services.reminders.cancel(ALICE.id, [id]);
      await at(HOUR + 10_000);

      expect(keep).toHaveBeenLastCalledWith(new Set([other]));
    });

    test('is tried at once after a restart', async () => {
      vi.spyOn(world.client.logger, 'error').mockReturnValue();
      await remind(world);
      world.bot.rest.fail(Routes.createMessage, DOWN);
      await at(HOUR);

      await world.restart();
      await world.services.reminders.sendDue();

      expect(inGeneral()).toEqual([`⏰ <@${ALICE.id}> water the plants`]);
    });

    test('is given up after a day, while one that repeats goes on', async () => {
      const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
      await remind(world, { text: 'once' });
      await remind(world, { text: 'daily', repeat: 'daily' });
      world.bot.rest.fail(Routes.createMessage, DOWN);

      await at(HOUR);
      await at(HOUR + DAY - 1);
      expect(await openTexts(world)).toEqual(['once', 'daily']);
      await at(3 * HOUR + DAY);

      expect(await openTexts(world)).toEqual(['daily']);
      expect(await world.services.reminders.list(ALICE.id)).toMatchObject([{ dueAt: NOON + HOUR + 2 * DAY }]);
      expect(logged).toHaveBeenCalledWith(expect.stringContaining('gave that up'), expect.anything());
    });
  });
});
