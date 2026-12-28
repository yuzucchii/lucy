import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { NOTE_FIELD, reminderForm, WHEN_FIELD } from '../../src/reminders/form';
import { ALICE, BOB, OWNER, STRANGER } from '../fakeDiscord';
import { DAY, HOUR, MINUTE, NOON, openTexts, remind, type ReminderWorld, reminderWorld, stamp } from './reminderWorld';

const TOMORROW_9 = Date.UTC(2026, 11, 28, 8);
const ZONE_LINE = '-# I took Europe/Berlin as your time zone. If that is not yours, tell me with /remind zone.';

describe('setting a reminder', () => {
  let world: ReminderWorld;
  beforeEach(async () => {
    world = await reminderWorld();
  });
  afterEach(() => world.close());

  describe('with /remind me', () => {
    test('says when it comes, to its person alone, and names the time zone that was assumed', async () => {
      const result = await world.as(ALICE).run('remind me', { when: 'tomorrow 9:00', what: 'call mum' });

      expect(result.content).toBe(`I will remind you on ${stamp(TOMORROW_9)}: call mum\n${ZONE_LINE}`);
      expect(result.ephemeral).toBe(true);
      expect(world.sent()).toEqual([]);
      expect(await world.services.reminders.list(ALICE.id)).toMatchObject([
        { text: 'call mum', dueAt: TOMORROW_9, timeZone: 'Europe/Berlin', repeat: 'none', private: false },
      ]);
    });

    test('says nothing of a time zone where it makes no difference, or when the person has told theirs', async () => {
      const alice = world.as(ALICE);
      const length = await alice.run('remind me', { when: 'in 20 minutes', what: 'tea' });
      expect(length.content).toBe(`I will remind you on ${stamp(NOON + 20 * MINUTE)}: tea`);

      await alice.run('remind zone', { zone: 'Tokyo' });
      const own = await alice.run('remind me', { when: 'tomorrow 9:00', what: 'call mum' });
      expect(own.content).toBe(`I will remind you on ${stamp(Date.UTC(2026, 11, 28, 0))}: call mum`);
    });

    test('says how often it comes and that it comes in a direct message', async () => {
      const options = { when: 'in 1 hour', what: 'stretch', repeat: 'weekdays', private: true };
      const { content } = await world.as(ALICE).run('remind me', options);

      // At the same time each day is a time of day, though none was typed.
      expect(content).toBe(
        `I will remind you on ${stamp(NOON + HOUR)}, then every weekday, in a direct message: stretch\n${ZONE_LINE}`,
      );
    });

    test('says what works when the time cannot be read, is over or is more than two years ahead', async () => {
      const ask = async (when: string): Promise<string | undefined> =>
        (await world.as(ALICE).run('remind me', { when, what: 'x' })).content;

      expect(await ask('when the cows come home')).toContain('I could not read that as a time.');
      expect(await ask('yesterday')).toContain('already over');
      expect(await ask('in 3 years')).toContain('more than 2 years ahead');
      expect(await openTexts(world)).toEqual([]);
    });

    test('is refused to who lacks the permission, and not answered to who may not use the bot', async () => {
      await world.services.access.save(OWNER.id, { kind: 'user', id: BOB.id }, { level: 'member', withheld: ['reminders'] });

      const options = { when: 'in 1 hour', what: 'x' };
      expect((await world.as(BOB).run('remind me', options)).content).toContain('"Reminders"');
      expect((await world.as(STRANGER).run('remind me', options)).messages).toEqual([]);
      expect(await openTexts(world, BOB)).toEqual([]);
      expect(await openTexts(world, STRANGER)).toEqual([]);
    });
  });

  describe('while someone types', () => {
    test('says how the time is understood and keeps what they typed', async () => {
      expect(await world.as(ALICE).complete('remind me', 'when', 'tomorrow 9')).toEqual([
        { name: 'Mon 28 Dec 2026, 09:00', value: 'tomorrow 9' },
      ]);
      await world.services.people.setTimeZone(ALICE.id, 'Tokyo');
      // In Tokyo it is 21:00 already.
      expect(await world.as(ALICE).complete('remind me', 'when', '20:00')).toEqual([
        { name: 'Mon 28 Dec 2026, 20:00', value: '20:00' },
      ]);
    });

    test('offers nothing for what cannot be read or sent', async () => {
      for (const typed of ['', 'tomo', 'yesterday']) {
        expect(await world.as(ALICE).complete('remind me', 'when', typed)).toEqual([]);
      }
      // Discord holds the length back only when the command is sent, and takes no value of more than 100 characters.
      const lax = await reminderWorld({ validateOptions: false });
      expect(await lax.as(ALICE).complete('remind me', 'when', `${' '.repeat(100)}tomorrow 9`)).toEqual([]);
      await lax.close();
    });

    test('offers time zones', async () => {
      expect(await world.as(ALICE).complete('remind zone', 'zone', 'berl')).toEqual([
        { name: 'Europe/Berlin', value: 'Europe/Berlin' },
      ]);
      expect(await world.as(ALICE).complete('remind zone', 'zone', '')).not.toEqual([]);
      expect(await world.as(ALICE).complete('remind zone', 'zone', 'munich')).toEqual([
        { name: 'Europe/Berlin', value: 'Europe/Berlin' },
      ]);
    });

    test('offers nothing to who may not have reminders', async () => {
      expect(await world.as(STRANGER).complete('remind me', 'when', 'tomorrow 9')).toEqual([]);
      expect(await world.as(STRANGER).complete('remind zone', 'zone', 'berl')).toEqual([]);
    });
  });

  describe('from the menu of a message', () => {
    test('asks when, and links to the message', async () => {
      const messageId = await world.post('the report is due', { author: BOB });
      const alice = world.as(ALICE);

      const opened = await alice.use('Remind me', messageId);
      expect(opened.modal).toMatchObject({ customId: `reminders:about:${messageId}`, title: 'Remind me' });
      expect(JSON.stringify(reminderForm(messageId).toJSON())).toContain('"value":"in 1 hour"');
      const sent = await alice.send(`reminders:about:${messageId}`, {
        [WHEN_FIELD]: 'tomorrow 9:00',
        [NOTE_FIELD]: 'read the report',
      });

      expect(sent.content).toBe(`I will remind you on ${stamp(TOMORROW_9)}: read the report\n${ZONE_LINE}`);
      expect(sent.ephemeral).toBe(true);
      expect(await world.services.reminders.list(ALICE.id)).toMatchObject([
        { messageId, channelId: world.general.id, text: 'read the report' },
      ]);
    });

    test('needs no note, and says what is wrong with the time', async () => {
      const messageId = await world.post('the report is due', { author: BOB });
      const alice = world.as(ALICE);
      await alice.use('Remind me', messageId);
      await alice.send(`reminders:about:${messageId}`, { [WHEN_FIELD]: 'in 1 hour', [NOTE_FIELD]: '' });
      expect(await openTexts(world)).toEqual(['Have another look at this message.']);

      await alice.use('Remind me', messageId);
      const wrong = await alice.send(`reminders:about:${messageId}`, { [WHEN_FIELD]: 'soon', [NOTE_FIELD]: '' });
      expect(wrong.content).toContain('I could not read that as a time.');
    });

    test('takes no form that names no message', async () => {
      const fields = { [WHEN_FIELD]: 'in 1 hour', [NOTE_FIELD]: 'x' };
      const sent = await world.as(ALICE).send('reminders:about:none', fields, { forged: true });

      expect(sent.content).toContain('I could not read that form.');
      expect(await openTexts(world)).toEqual([]);
    });
  });

  describe('by asking the bot', () => {
    test('has the model set it for who asks, where they ask, with a link to the question', async () => {
      world.model.state.turns = [[{ name: 'set_reminder', args: { when: 'tomorrow 9:00', what: 'call mum' } }]];
      world.model.state.answer = 'Will do.';

      const messageId = await world.post('remind me to call mum tomorrow at 9', { mention: true });

      expect(await world.services.reminders.list(ALICE.id)).toMatchObject([
        { text: 'call mum', dueAt: TOMORROW_9, channelId: world.general.id, messageId, private: false },
      ]);
      const told = JSON.stringify(world.model.requests.at(-1)?.messages);
      expect(told).toContain('Monday, 28 December 2026, 09:00 (Europe/Berlin)');
      expect(told).toContain(stamp(TOMORROW_9));
      expect(told).toContain('They have not told their time zone');
    });
  });

  describe('by asking the bot in private', () => {
    test('has it come as a direct message, so that nobody else reads what it is about', async () => {
      world.model.state.turns = [[{ name: 'set_reminder', args: { when: 'in 1 hour', what: 'buy a ring' } }]];
      await world.as(ALICE).run('ask', { question: 'remind me in an hour to buy a ring', private: true });

      world.clock.now += HOUR;
      await world.services.reminders.sendDue();

      expect(world.direct(ALICE.id).map(({ content }) => content)).toEqual(['⏰ buy a ring']);
      const readByBob = world.as(BOB).sees().map(({ content }) => content);
      expect(readByBob.join('\n')).not.toContain('ring');
    });
  });

  describe('beyond a limit', () => {
    test('refuses a text of more than 500 characters or of none', async () => {
      await expect(remind(world, { text: 'x'.repeat(501) })).rejects.toThrow('Please keep it to 500 characters.');
      await expect(remind(world, { text: ' \n ' })).rejects.toThrow('Tell me what to remind you of.');
      expect((await remind(world, { text: 'x'.repeat(500) })).text).toHaveLength(500);
    });

    test('refuses more than 50 open ones of one person, also at the same moment', async () => {
      const all = await Promise.allSettled(Array.from({ length: 52 }, () => remind(world)));

      expect(all.filter(({ status }) => status === 'fulfilled')).toHaveLength(50);
      const { content } = await world.as(ALICE).run('remind me', { when: 'in 1 hour', what: 'one more' });
      expect(content).toContain('You already have 50 reminders open');
      await remind(world, { userId: BOB.id });
    });

    test('refuses a time more than two years ahead', async () => {
      await expect(remind(world, { when: '2028-12-28' })).rejects.toThrow('more than 2 years ahead');
      expect((await remind(world, { when: '2028-12-26' })).dueAt).toBeGreaterThan(NOON + 729 * DAY);
    });
  });

  describe('with /remind list', () => {
    test('shows them soonest first, also the private ones, and removes those that are chosen', async () => {
      await remind(world, { text: 'later', when: 'in 3 hours', repeat: 'daily' });
      await remind(world, { text: 'sooner', private: true });
      await remind(world, { text: 'between', when: 'in 2 hours' });
      await remind(world, { userId: BOB.id, text: 'of Bob' });
      const alice = world.as(ALICE);

      const listed = await alice.run('remind list');
      expect(listed.ephemeral).toBe(true);
      expect(listed.content).toBe(
        [
          'Your reminders, soonest first:',
          `- ${stamp(NOON + HOUR)}, in a direct message: sooner`,
          `- ${stamp(NOON + 2 * HOUR)}: between`,
          `- ${stamp(NOON + 3 * HOUR)}, every day: later`,
        ].join('\n'),
      );
      const [menu] = alice.sees().at(-1)?.selects ?? [];
      expect(menu?.options.map(({ label }) => label)).toEqual(['sooner', 'between', 'later']);

      const values = menu?.options.filter(({ label }) => label !== 'between').map(({ value }) => value) ?? [];
      await alice.choose('Remove reminders', values);
      expect(await openTexts(world)).toEqual(['between']);
      expect(alice.sees().at(-1)?.content).toBe(`Removed 2. Still set:\n- ${stamp(NOON + 2 * HOUR)}: between`);
      expect(alice.sees().at(-1)?.selects[0]?.options.map(({ label }) => label)).toEqual(['between']);
      expect(await openTexts(world, BOB)).toEqual(['of Bob']);
    });

    test('says so when there are none, and when the last one is removed', async () => {
      const alice = world.as(ALICE);
      expect((await alice.run('remind list')).content).toContain('You have no reminders.');
      const { id } = await remind(world);

      await alice.run('remind list');
      await alice.choose('Remove reminders', String(id));

      expect(alice.sees().at(-1)).toMatchObject({ content: 'Removed. Nothing is left here.', selects: [] });
    });

    test('has room for 50 of the longest, each in one menu', async () => {
      for (let i = 0; i < 50; i++) await remind(world, { text: `${i} ${'x'.repeat(490)}` });
      const alice = world.as(ALICE);
      await alice.run('remind list');

      const messages = alice.sees().filter(({ selects }) => selects.length);
      expect(messages.length).toBeGreaterThan(1);
      expect(messages.every(({ content }) => content.length <= 2000)).toBe(true);
      expect(messages.flatMap(({ selects }) => selects.flatMap(({ options }) => options))).toHaveLength(50);
      expect(world.as(BOB).sees().filter(({ selects }) => selects.length)).toEqual([]);
    });

    test('goes on showing on each page only what that page had, also once something on it is removed', async () => {
      for (let i = 10; i < 22; i++) await remind(world, { text: `${i} ${'x'.repeat(190)}` });
      const alice = world.as(ALICE);
      await alice.run('remind list');
      const menus = () => alice.sees().flatMap(({ selects }) => selects);
      const pages = (): string[][] => menus().map(({ options }) => options.map(({ label }) => label.slice(0, 2)));
      const [first = [], last = [], ...others] = pages();
      expect([first[0], last.at(-1), others]).toEqual(['10', '21', []]);

      await alice.choose('Remove reminders', menus().at(-1)?.options[0]?.value ?? '');

      expect(alice.sees().at(-1)?.content).toContain('Removed 1. Still set:');
      expect(pages()).toEqual([first, last.slice(1)]);
    });

    test('removes nothing of somebody else, whatever is sent', async () => {
      const { id } = await remind(world, { userId: BOB.id });

      for (const value of [String(id), 'x', '-1']) {
        await world.as(ALICE).choose('reminders:remove', value, { forged: true });
      }

      expect(await openTexts(world, BOB)).toEqual(['water the plants']);
    });
  });

  describe('with /remind zone', () => {
    test('keeps the time zone, says what time it is there, and leaves what is set alone', async () => {
      const { dueAt } = await remind(world, { when: 'tomorrow 9:00' });

      const { content } = await world.as(ALICE).run('remind zone', { zone: 'new york' });

      expect(content).toContain('Your time zone is America/New_York now. It is Sun 27 Dec 2026, 07:00 there.');
      expect(await world.services.people.timeZoneOf(ALICE.id)).toEqual({ zone: 'America/New_York', own: true });
      expect(await world.services.reminders.list(ALICE.id)).toMatchObject([{ dueAt }]);
    });

    test('says what works when there is no such zone', async () => {
      expect((await world.as(ALICE).run('remind zone', { zone: 'the moon' })).content).toContain(
        'I do not know that place.',
      );
    });
  });
});
