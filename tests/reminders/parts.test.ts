import { apiUser } from '@slipher/testing';
import { SeyfertError } from 'seyfert';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { type Database, openDatabase } from '../../src/database';
import type { Prisma } from '../../src/generated/prisma/client';
import { addReminder } from '../../src/models/reminder';
import { readReminderButton, REMINDER_BUTTON, REMINDER_CHOICES, reminderButtonId } from '../../src/reminders/buttonId';
import { Delivery } from '../../src/reminders/delivery';
import { isRefusedForGood } from '../../src/reminders/discordRefusal';
import { dueMessage, readDueMessage } from '../../src/reminders/dueMessage';
import { Retries } from '../../src/reminders/retries';
import { makeAddReminderInput, makeReminder } from '../factories/reminder';
import { ALICE, OWNER } from '../fakeDiscord';
import { DAY, HOUR, openTexts, remind, reminderWorld } from './reminderWorld';

const LONGEST = '1'.repeat(20);

describe('the custom id of a reminder’s button', () => {
  test('holds the longest ids there are and is read back', () => {
    for (const choice of REMINDER_CHOICES) {
      const button = { choice, userId: LONGEST, guildId: LONGEST, channelId: LONGEST };
      const id = reminderButtonId(button);

      expect(id.length).toBeLessThanOrEqual(100);
      expect(REMINDER_BUTTON.test(id)).toBe(true);
      expect(readReminderButton(id)).toEqual(button);
    }
  });

  test.each(['', 'reminder:1h', 'reminder:2h:1:2:3', 'reminder:1h:1:2:x', 'reminder:1h:1:2:3:4', 'malachite:confirm:1'])(
    'is not read from "%s"',
    (id) => expect(readReminderButton(id)).toBeUndefined(),
  );
});

describe('the message of a reminder', () => {
  const now = makeReminder().dueAt + HOUR;

  test('is within what Discord takes when everything in it is as long as it can be, and is read back', () => {
    const longest = makeReminder({
      userId: LONGEST,
      guildId: LONGEST,
      channelId: LONGEST,
      messageId: LONGEST,
      text: 'x'.repeat(500),
      repeat: 'weekdays',
    });
    const { content } = dueMessage([longest], { direct: false, now });

    expect(content.length).toBeLessThan(1000);
    expect(readDueMessage(content, LONGEST, false)).toEqual([
      { text: longest.text, about: { guildId: LONGEST, channelId: LONGEST, messageId: LONGEST } },
    ]);
  });

  test.each(['- milk', '-# small', '3 reminders:', '<@5> hi', '⏰ up', 'a ([message](https://discord.com/channels/1/2/x))'])(
    'gives back the text "%s" as it was, alone and among others',
    (text) => {
      const reminder = makeReminder({ text });
      for (const direct of [true, false]) {
        const alone = dueMessage([reminder], { direct, now }).content;
        const shared = dueMessage([reminder, reminder], { direct, now }).content;
        expect(readDueMessage(alone, reminder.userId, direct)).toEqual([{ text }]);
        expect(readDueMessage(shared, reminder.userId, direct)).toEqual([{ text }, { text }]);
      }
    },
  );

  test('says which part of several was late', () => {
    const late = makeReminder();
    const { content } = dueMessage([late, makeReminder({ dueAt: now })], { direct: true, now });

    expect(content).toContain('-# I was offline when some of these were due.');
    expect(dueMessage([late, late], { direct: true, now }).content).toContain('-# I was offline when these were due.');
  });

  test('is read from nothing else', () => {
    expect(readDueMessage('hello', '1', false)).toEqual([]);
    expect(readDueMessage('⏰ <@2> hello', '1', false)).toEqual([]);
    expect(readDueMessage('', '1', true)).toEqual([]);
  });
});

describe('what Discord refuses', () => {
  const refusal = (status: number, code?: number): SeyfertError =>
    new SeyfertError('API_ERROR', { metadata: { status, response: code === undefined ? 'text' : { code } } });

  test.each([
    [404, 10003],
    [404, undefined],
    [403, 50001],
    [403, 50007],
    [403, 50013],
    [403, 20009],
    [403, 50278],
    [400, 50035],
  ])('for good is %s with the code %s', (status, code) => {
    expect(isRefusedForGood(refusal(status, code))).toBe(true);
  });

  test.each([
    [500, 0],
    [503, undefined],
    [429, undefined],
    [401, 0],
    [403, undefined],
    [403, 0],
    [403, 40003],
    [403, 40004],
    [403, 40333],
    [400, 40003],
  ])('for now is %s with the code %s', (status, code) => {
    expect(isRefusedForGood(refusal(status, code))).toBe(false);
  });

  test('is nothing when Discord did not answer at all', () => {
    expect(isRefusedForGood(new TypeError('fetch failed'))).toBe(false);
    expect(isRefusedForGood(new SeyfertError('API_REQUEST_TIMEOUT', { metadata: { timeout: 1 } }))).toBe(false);
  });
});

describe('trying again', () => {
  test('waits twice as long each time, an hour at most, and gives up after a day', () => {
    let now = 0;
    const retries = new Retries(() => now);
    const reminder = makeReminder();
    const pauses: number[] = [];
    let isOver = false;
    while (!isOver) {
      ({ isOver } = retries.fail(reminder));
      const from = now;
      while (retries.isWaiting(reminder)) now += 30_000;
      pauses.push((now - from) / 30_000);
    }

    expect(pauses.slice(0, 9)).toEqual([1, 2, 4, 8, 16, 32, 64, 120, 120]);
    expect(now).toBeGreaterThanOrEqual(DAY);
    expect(now).toBeLessThan(DAY + 3 * HOUR);
  });

  test('starts over for the next time of one that repeats, and forgets what is gone', () => {
    const retries = new Retries(() => 0);
    const reminder = makeReminder();
    expect(retries.fail(reminder).isFirst).toBe(true);
    expect(retries.fail(reminder).isFirst).toBe(false);

    const next = makeReminder({ dueAt: reminder.dueAt + DAY });
    expect(retries.isWaiting(next)).toBe(false);
    expect(retries.fail(next).isFirst).toBe(true);
    retries.keep(new Set([reminder.id]));
    expect(retries.size).toBe(1);
    retries.keep(new Set());
    expect(retries.size).toBe(0);
  });
});

describe('a reminder that was sent and could not be noted', () => {
  let database: Database | undefined;
  afterEach(() => database?.close());

  test('is not sent again, and noted as soon as that works', async () => {
    const world = await reminderWorld();
    database = await openDatabase(world.databasePath);
    const onError = vi.fn();
    const { access, now } = world.services;
    const delivery = new Delivery({ database, access, client: world.client, now, onError });
    await remind(world);
    world.clock.now += HOUR;
    vi.spyOn(database, 'transaction').mockRejectedValueOnce(new Error('disk full'));

    await delivery.sendDue(() => false);
    expect(await openTexts(world)).toEqual(['water the plants']);
    await delivery.sendDue(() => false);

    expect(world.shown(world.general.id).map(({ content }) => content)).toEqual([`⏰ <@${ALICE.id}> water the plants`]);
    expect(await openTexts(world)).toEqual([]);
    expect(onError).toHaveBeenCalledTimes(1);
    await world.close();
  });

  test('does not hold up one that is due later, however many could not be noted', async () => {
    const world = await reminderWorld();
    database = await openDatabase(world.databasePath);
    const { access, now } = world.services;
    const delivery = new Delivery({ database, access, client: world.client, now, onError: vi.fn() });
    const others = Array.from({ length: 10 }, (_, i) => apiUser({ id: `81000000000000000${i}`, username: `member${i}` }));
    for (const user of others) {
      world.server.join(user);
      await access.save(OWNER.id, { kind: 'user', id: user.id }, { level: 'member' });
    }
    const dueAt = world.clock.now + HOUR;
    await database.transaction(async (db: Prisma.TransactionClient): Promise<void> => {
      const here = { guildId: world.guild.id, channelId: world.general.id } as const;
      // As many as one look takes. The 50 of each person share a message.
      for (const { id: userId } of others) {
        for (let i = 0; i < 50; i++) await addReminder(db, makeAddReminderInput({ ...here, userId, dueAt }));
      }
      const { id: userId } = ALICE;
      await addReminder(db, makeAddReminderInput({ ...here, userId, dueAt: dueAt + 10_000, text: 'later' }));
    });
    vi.spyOn(database, 'transaction').mockRejectedValue(new Error('disk full'));

    world.clock.now = dueAt;
    await delivery.sendDue(() => false);
    const texts = (): string[] => world.shown(world.general.id).map(({ content }) => content);
    expect(texts()).toHaveLength(others.length);
    // The first ones are still those that are due the longest.
    world.clock.now = dueAt + 10_000;
    await delivery.sendDue(() => false);

    expect(texts().slice(others.length)).toEqual([`⏰ <@${ALICE.id}> later`]);
    await world.close();
  });
});
