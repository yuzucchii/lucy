import { Routes } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { spawnCard } from '../../src/discord/confirmCard';
import { reminderButtonId } from '../../src/reminders/buttonId';
import { ALICE, BOB, OWNER, type ShownMessage, STRANGER } from '../fakeDiscord';
import { DAY, HOUR, MINUTE, NOON, openTexts, remind, type ReminderWorld, reminderWorld, stamp } from './reminderWorld';

const ZONE_LINE = '-# I took Europe/Berlin as your time zone. If that is not yours, tell me with /remind zone.';

describe('the buttons under a reminder', () => {
  let world: ReminderWorld;
  beforeEach(async () => {
    world = await reminderWorld();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await world.close();
  });

  /** Has the reminders of an hour from now come. */
  const come = async (): Promise<void> => {
    world.clock.now = NOON + HOUR;
    await world.services.reminders.sendDue();
  };
  const latest = (): ShownMessage | undefined => world.shown(world.general.id).at(-1);
  const text = `⏰ <@${ALICE.id}> water the plants`;

  test.each([
    ['In 10 minutes', NOON + HOUR + 10 * MINUTE, ''],
    ['In 1 hour', NOON + 2 * HOUR, ''],
    ['Tomorrow', Date.UTC(2026, 11, 28, 8), `\n${ZONE_LINE}`],
  ])('put it off with "%s", say until when, and go', async (label, dueAt, note) => {
    const messageId = await world.post('the report', { author: BOB });
    await remind(world, { messageId });
    await come();
    const before = latest()?.content;

    await world.as(ALICE).press(label);

    expect(latest()).toMatchObject({ content: `${before}\n-# Put off until ${stamp(dueAt)}.${note}`, buttons: [] });
    expect(await world.services.reminders.list(ALICE.id)).toMatchObject([
      { text: 'water the plants', dueAt, repeat: 'none', messageId, channelId: world.general.id, private: false },
    ]);
    world.clock.now = dueAt;
    await world.services.reminders.sendDue();
    expect(latest()?.content).toBe(before);
  });

  test('mean nine o’clock in the time zone of their person with "Tomorrow"', async () => {
    await world.services.people.setTimeZone(ALICE.id, 'Tokyo');
    await remind(world);
    await come();

    await world.as(ALICE).press('Tomorrow');

    expect(latest()?.content).toBe(`${text}\n-# Put off until ${stamp(Date.UTC(2026, 11, 28, 0))}.`);
  });

  test('end it with "Done", and nothing comes again', async () => {
    await remind(world);
    await come();

    await world.as(ALICE).press('Done');

    expect(latest()).toMatchObject({ content: `${text}\n-# ✅ Done.`, buttons: [] });
    expect(await openTexts(world)).toEqual([]);
  });

  test('do one thing when they are pressed twice at once, or again later', async () => {
    await remind(world);
    await come();
    const alice = world.as(ALICE);
    const messageId = latest()?.id;
    const button = latest()?.buttons[2]?.customId ?? '';

    await Promise.all([alice.press('In 1 hour'), alice.press('In 1 hour'), alice.press('Done')]);

    expect(await openTexts(world)).toHaveLength(1);
    const { content } = latest() ?? {};
    expect(content).toBe(`${text}\n-# Put off until ${stamp(NOON + 2 * HOUR)}.`);
    const again = await alice.press(button, { messageId, forged: true });
    expect(again.followups[0]?.content).toContain('This button does nothing any more.');
    expect(await openTexts(world)).toHaveLength(1);
  });

  test('can be pressed again after what was chosen could not be done', async () => {
    await remind(world);
    await come();
    for (let i = 0; i < 50; i++) await remind(world, { when: 'in 5 hours', text: `task ${i}` });
    const alice = world.as(ALICE);

    const refused = await alice.press('In 1 hour');
    expect(refused.followups[0]?.content).toContain('You already have 50 reminders open');
    expect(latest()?.buttons).toHaveLength(4);
    await alice.press('Done');
    expect(latest()?.buttons).toEqual([]);
  });

  test('do nothing for anybody else', async () => {
    await remind(world);
    await come();

    const bob = await world.as(BOB).press('In 1 hour');
    expect(bob.followups[0]?.content).toContain('somebody else’s');
    expect((await world.as(STRANGER).press('In 1 hour')).messages).toEqual([]);

    expect(latest()).toMatchObject({ content: text, edited: false });
    expect(await openTexts(world)).toEqual([]);
    expect(await openTexts(world, BOB)).toEqual([]);
  });

  test('do nothing for who has lost the permission, and say which', async () => {
    await remind(world);
    await come();
    await world.services.access.save(OWNER.id, { kind: 'user', id: ALICE.id }, { level: 'member', withheld: ['reminders'] });

    expect((await world.as(ALICE).press('In 1 hour')).content).toContain('"Reminders"');
    expect(latest()?.buttons).toHaveLength(4);
  });

  test('work after a restart', async () => {
    await remind(world, { text: 'a [link](https://example.com) - and *stars*' });
    await come();

    await world.restart();
    await world.as(ALICE).press('In 1 hour');

    expect(await openTexts(world)).toEqual(['a [link](https://example.com) - and *stars*']);
  });

  test('put off a repeating one for once, and the series goes on', async () => {
    await remind(world, { repeat: 'daily' });
    await come();

    await world.as(ALICE).press('In 10 minutes');

    expect(await world.services.reminders.list(ALICE.id)).toMatchObject([
      { repeat: 'none', dueAt: NOON + HOUR + 10 * MINUTE },
      { repeat: 'daily', dueAt: NOON + HOUR + DAY },
    ]);
  });

  test('put off all that share a message, each with its link', async () => {
    const messageId = await world.post('the report', { author: BOB });
    for (let i = 1; i <= 6; i++) await remind(world, { text: `task ${i}` });
    await remind(world, { text: 'task 7', messageId });
    await come();

    await world.as(ALICE).press('In 1 hour');

    const open = await world.services.reminders.list(ALICE.id);
    expect(open.map(({ text: of }) => of)).toEqual([1, 2, 3, 4, 5, 6, 7].map((i) => `task ${i}`));
    expect(open.map((reminder) => reminder.messageId)).toEqual([null, null, null, null, null, null, messageId]);
  });

  test('keep it in the channel they are in, whatever its text looks like', async () => {
    const link = `([message](https://discord.com/channels/${world.guild.id}/${world.staff.id}/123))`;
    for (let i = 1; i <= 6; i++) await remind(world, { text: `task ${i} ${link}` });
    await come();

    await world.as(ALICE).press('In 1 hour');

    const open = await world.services.reminders.list(ALICE.id);
    expect(open).toHaveLength(6);
    for (const { channelId, messageId } of open) expect([channelId, messageId]).toEqual([world.general.id, null]);
  });

  test('do nothing on a message that is not a reminder of the bot', async () => {
    const id = { userId: ALICE.id, guildId: world.guild.id, channelId: world.general.id };
    const pressed = await world.as(ALICE).press(reminderButtonId({ choice: '1h', ...id }), { forged: true });

    expect(pressed.followups[0]?.content).toContain('This button does nothing any more.');
    expect(await openTexts(world)).toEqual([]);
  });

  test('do nothing on a message of somebody else that reads like a reminder', async () => {
    const customId = reminderButtonId({
      choice: '1h',
      userId: ALICE.id,
      guildId: world.guild.id,
      channelId: world.general.id,
    });
    const written = await world.post(text, { author: BOB });
    const message = world.server.message(written);
    const button = { type: 2, style: 2, label: 'In 1 hour', custom_id: customId } as const;
    message.components = [{ type: 1, components: [button] }];

    const pressed = await world.as(ALICE).press(customId, { messageId: written, forged: true });

    expect(pressed.followups[0]?.content).toContain('This button does nothing any more.');
    expect(await openTexts(world)).toEqual([]);
  });

  describe('in a direct message', () => {
    /** Alice has her access from a role alone, and gets a reminder directly. */
    const comeDirectly = async (): Promise<string> => {
      const { access } = world.services;
      await access.remove(OWNER.id, { kind: 'user', id: ALICE.id });
      const role = { kind: 'role', id: world.staffRole.id, guildId: world.guild.id } as const;
      await access.save(OWNER.id, role, { level: 'member' });
      world.server.setRoles(ALICE, [world.staffRole.id]);
      await remind(world, { private: true });
      await come();
      return world.server.directChannel(ALICE.id);
    };

    test('work for who has access through a role alone, asking Discord once', async () => {
      const channelId = await comeDirectly();
      const asked = (): number => world.bot.restCalls(Routes.fetchMember).length;
      const before = asked();

      await world.as(ALICE, { channelId }).press('In 1 hour');

      expect(asked() - before).toBe(1);
      expect(world.direct(ALICE.id).at(-1)).toMatchObject({
        content: `⏰ water the plants\n-# Put off until ${stamp(NOON + 2 * HOUR)}.`,
        buttons: [],
      });
      expect(await world.services.reminders.list(ALICE.id)).toMatchObject([{ private: true, guildId: world.guild.id }]);
    });

    test('work when the press names no server and no member, as Discord sends it', async () => {
      const channelId = await comeDirectly();
      const [shown] = world.direct(ALICE.id);

      // `world.as` names the server of the person also in a direct message.
      await world.bot.clickButton(shown?.buttons[0]?.customId ?? '', {
        user: ALICE,
        guildId: null,
        channel: world.server.channel(channelId),
        source: shown?.id,
      });

      expect(world.direct(ALICE.id)[0]).toMatchObject({ content: '⏰ water the plants\n-# ✅ Done.', buttons: [] });
    });

    test('work after a restart as well', async () => {
      const channelId = await comeDirectly();
      await world.restart();

      await world.as(ALICE, { channelId }).press('Done');

      expect(world.direct(ALICE.id).at(-1)?.buttons).toEqual([]);
    });

    test('are not answered once the role is gone or Discord does not say', async () => {
      const channelId = await comeDirectly();
      vi.spyOn(world.client.logger, 'warn').mockReturnValue();
      const alice = world.as(ALICE, { channelId });

      const mend = world.bot.rest.fail(Routes.fetchMember, { status: 500 });
      expect((await alice.press('In 1 hour')).deferredUpdate).toBe(false);
      mend();
      world.server.setRoles(ALICE, []);
      expect((await alice.press('In 1 hour')).deferredUpdate).toBe(false);

      expect(world.direct(ALICE.id).at(-1)?.buttons).toHaveLength(4);
      expect(await openTexts(world)).toEqual([]);
    });

    test('leave every other button there as closed as it was', async () => {
      const channelId = await comeDirectly();
      const [button] = spawnCard('00000000-0000-4000-8000-000000000000', 'x').components[0]?.toJSON().components ?? [];
      const customId = button && 'custom_id' in button ? button.custom_id : '';
      const asked = world.bot.restCalls(Routes.fetchMember).length;

      const pressed = await world.as(ALICE, { channelId }).press(customId, { forged: true });

      expect(customId).toContain('malachite:');
      expect(pressed.messages).toEqual([]);
      expect(pressed.deferredUpdate).toBe(false);
      expect(world.bot.restCalls(Routes.fetchMember)).toHaveLength(asked);
    });
  });
});
