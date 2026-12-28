import type { ApiUser } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { RefBook } from '../../src/context/refBook';
import type { ToolArguments, ToolResult } from '../../src/malachite/client';
import type { ToolScope } from '../../src/tools/tool';
import { ALICE, BOB } from '../fakeDiscord';
import { HOUR, NOON, openTexts, remind, type ReminderWorld, reminderWorld, stamp } from './reminderWorld';

describe('the tools for reminders', () => {
  let world: ReminderWorld;
  beforeEach(async () => {
    world = await reminderWorld();
  });
  afterEach(() => world.close());

  const run = async (
    name: string,
    args: ToolArguments = {},
    scope: Partial<ToolScope> = {},
    { id, username }: ApiUser = ALICE,
  ): Promise<ToolResult> => {
    const tool = world.services.ownTools.reminders.find(({ definition }) => definition.name === name);
    if (!tool) throw new Error(`There is no tool ${name}.`);
    return tool.run(args, {
      guildId: world.guild.id,
      channelId: world.general.id,
      asker: { id, name: username, roleIds: [] },
      private: false,
      readable: new Set(),
      refs: new RefBook(),
      channelName: (): Promise<string> => Promise.resolve('general'),
      timeZone: 'Europe/Berlin',
      ...scope,
    });
  };

  test('set one in the time zone of the question and give the time to show', async () => {
    const { text, isError } = await run('set_reminder', { when: 'tomorrow 9:00', what: 'call mum' }, { timeZone: 'Asia/Tokyo' });

    const at = Date.UTC(2026, 11, 28, 0);
    expect(isError).toBe(false);
    expect(text).toContain(`#1: Monday, 28 December 2026, 09:00 (Asia/Tokyo), ${stamp(at)}: “call mum”`);
    expect(await world.services.reminders.list(ALICE.id)).toMatchObject([{ dueAt: at, messageId: null }]);
  });

  test('set one that repeats, and tell the model what is wrong with the arguments', async () => {
    expect((await run('set_reminder', { when: 'in 1 hour', what: 'stretch', repeat: 'daily' })).text).toContain('every day');

    const unread = await run('set_reminder', { when: 'soon', what: 'x' });
    expect(unread.text).toContain('I could not read that as a time.');
    expect(unread.isError).toBe(true);
    expect((await run('set_reminder', { when: 'in 1 hour', what: 'x'.repeat(501) })).isError).toBe(true);
    expect((await run('set_reminder', { when: 'in 1 hour', what: 'x', repeat: 'hourly' })).isError).toBe(true);
    expect((await run('set_reminder', { when: 'in 1 hour', what: 'x', userId: BOB.id })).isError).toBe(true);
    expect(await openTexts(world)).toEqual(['stretch']);
  });

  test('say in which time zone a time was taken only when that matters', async () => {
    const assumed = 'They have not told their time zone';

    expect((await run('set_reminder', { when: 'friday 18:30', what: 'x' })).text).toContain(assumed);
    expect((await run('set_reminder', { when: 'in 2 hours', what: 'x' })).text).not.toContain(assumed);
    await run('set_time_zone', { zone: 'Tokyo' });
    // The question was asked before that, in the zone of the bot.
    const { text } = await run('set_reminder', { when: 'tomorrow 9:00', what: 'x' });
    expect(text).not.toContain(assumed);
    expect(text).toContain('09:00 (Asia/Tokyo)');
  });

  test('list the reminders of the asker alone, and keep to themselves what a private one is about', async () => {
    expect((await run('list_reminders')).text).toBe('They have no reminders.');
    await remind(world, { text: 'buy a ring', private: true });
    await remind(world, { text: 'stretch', when: 'in 2 hours' });
    await remind(world, { text: 'of Bob', userId: BOB.id });

    const { text } = await run('list_reminders');

    expect(text).toContain(`#1: Sunday, 27 December 2026, 14:00 (Europe/Berlin), ${stamp(NOON + HOUR)}: (private:`);
    expect(text).toContain('“stretch”');
    expect(text).not.toContain('ring');
    expect(text).not.toContain('of Bob');
  });

  test('set a private one when they ask in private, where they may name it because nobody else reads that', async () => {
    const alone = { private: true };

    const { text } = await run('set_reminder', { when: 'in 1 hour', what: 'buy a ring' }, alone);

    expect(text).toContain('“buy a ring”');
    expect(text).toContain('as a direct message');
    expect((await run('list_reminders', {}, alone)).text).toContain('“buy a ring”');
    expect((await run('list_reminders')).text).not.toContain('ring');
    expect((await run('cancel_reminder', { id: 1 })).text).not.toContain('ring');
  });

  test('remove one of the asker, and treat that of somebody else like one that does not exist', async () => {
    const own = await remind(world);
    const other = await remind(world, { userId: BOB.id });

    const wrong = await run('cancel_reminder', { id: other.id });
    const missing = await run('cancel_reminder', { id: 99 });
    expect(wrong.isError).toBe(true);
    expect(wrong.text.replace(String(other.id), '99')).toBe(missing.text);
    expect((await run('cancel_reminder', { id: own.id })).text).toContain('Removed. #1:');

    expect(await openTexts(world)).toEqual([]);
    expect(await openTexts(world, BOB)).toEqual(['water the plants']);
  });

  test('keep the time zone of the asker, or say that there is no such zone', async () => {
    expect((await run('set_time_zone', { zone: 'New York' })).text).toContain('Their time zone is America/New_York now.');
    expect(await run('set_time_zone', { zone: 'the moon' })).toMatchObject({ isError: true });

    expect((await world.services.people.timeZoneOf(ALICE.id)).zone).toBe('America/New_York');
    expect((await world.services.people.timeZoneOf(BOB.id)).own).toBe(false);
  });

  test('list 50 of the longest in what one tool result may hold', async () => {
    for (let i = 0; i < 50; i++) await remind(world, { text: 'x'.repeat(500), repeat: 'weekdays' });

    const { text } = await run('list_reminders');

    expect(text).toContain('#50:');
    expect(text.length).toBeLessThan(10_000);
  });
});
