import { type ApiUser, Routes } from '@slipher/testing';
import { PermissionFlagsBits } from 'seyfert';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AccessChange, AccessSubject } from '../src/access';
import type { AccessEntry } from '../src/models/accessEntry';
import { ALICE, BOB, OWNER, type Person, setup, type ShownMessage, STRANGER, type TestWorld } from './fakeDiscord';
import { fakeMalachite } from './fakeMalachite';
import { fakeAgent } from './fakeReplyAgent';

const NOON = Date.UTC(2026, 5, 1, 12);
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
/** The controls of a panel, each with something that can be sent with it. */
const CONTROLS = [
  ['level', 'admin'],
  ['permissions', 'web'],
  ['limit', '5'],
  ['time', '1h'],
  ['block', undefined],
  ['unblock', undefined],
  ['remove', undefined],
] as const;

describe('the access panel', () => {
  let world: TestWorld;
  let owner: Person;
  let now: number;

  const start = async (options: Parameters<typeof setup>[0] = {}): Promise<void> => {
    now = NOON;
    world = await setup({ now: () => now, allowed: [], malachite: fakeMalachite().client, ...options });
    owner = world.as(OWNER);
    world.model.state.answer = 'Hello.';
  };
  afterEach(() => world.close());

  const person = ({ id }: ApiUser): AccessSubject => ({ kind: 'user', id });
  const staff = (): AccessSubject => ({ kind: 'role', id: world.staffRole.id, guildId: world.guild.id });
  const allow = (subject: AccessSubject, change: AccessChange): Promise<AccessEntry> =>
    world.services.access.save(OWNER.id, subject, change);
  const entries = (): AccessEntry[] => world.services.access.list(OWNER.id);
  const entryOf = ({ id }: { id: string }): AccessEntry | undefined =>
    entries().find(({ subjectId }) => subjectId === id);
  /** The custom id a control has on a panel, the latest when none is named, or would have for an entry that lets in. */
  const control = (
    name: string,
    { id }: { id: string },
    kind: 'user' | 'role' = 'user',
    messageId?: string,
  ): string => {
    const start = `access:${name}:${kind}:${id}:`;
    const found = owner
      .sees()
      .filter((shown) => messageId === undefined || shown.id === messageId)
      .toReversed()
      .flatMap(({ selects, buttons }) => [...selects, ...buttons])
      .find(({ customId = '' }) => customId.startsWith(start));
    return found?.customId ?? `${start}allowed`;
  };
  /** The panel that was opened last, or an older one by its id. */
  const panel = (messageId?: string): ShownMessage => {
    const seen = owner.sees().filter(({ embeds }) => embeds.length);
    const found = messageId === undefined ? seen.at(-1) : seen.find(({ id }) => id === messageId);
    return found ?? expect.fail('The owner sees no panel.');
  };
  const open = async (who: ApiUser | TestWorld['staffRole']): Promise<string> => {
    await owner.run('access edit', { who });
    return panel().id;
  };
  const field = (name: string, shown: ShownMessage = panel()): string =>
    shown.embeds[0]?.fields.find((one) => one.name === name)?.value ?? expect.fail(`The panel says nothing of ${name}.`);
  /** What can be used on the panel now, by the names of the controls. */
  const usable = (shown: ShownMessage = panel()): string[] =>
    [...shown.selects, ...shown.buttons]
      .filter(({ disabled }) => !disabled)
      .map(({ customId = '' }) => customId.split(':')[1] ?? '');
  const isAnswered = async (author: ApiUser, roles?: string[]): Promise<boolean> => {
    const before = world.sent().length;
    await world.post('hi', { author, mention: true, roles });
    return world.sent().length > before;
  };

  describe('/access add', () => {
    test('lets a person in for as long and as much as was said, and shows the panel under one sentence', async () => {
      await start();

      const added = await owner.run('access add', { who: ALICE, level: 'member', for: '7d', questions: 7 });

      expect(added.ephemeral).toBe(true);
      expect(added.content).toBe(
        `<@${ALICE.id}> is now a member and can use chat, web search, files and reminders, at most 7 questions a day, until <t:${(NOON + 7 * DAY) / 1000}:F>.`,
      );
      expect(entryOf(ALICE)).toMatchObject({ level: 'member', dailyQuestions: 7, expiresAt: NOON + 7 * DAY });
      expect(field('Questions a day')).toBe('7, 0 used today');
      expect(panel().selects.map(({ customId }) => customId)).toContain(control('level', ALICE));
      expect(await isAnswered(ALICE)).toBe(true);
      expect(field('Questions a day', panel(await open(ALICE)))).toBe('7, 1 used today');
    });

    test('is for always and without a limit when nothing else is said', async () => {
      await start();

      const added = await owner.run('access add', { who: ALICE, level: 'admin' });

      expect(added.content).toBe(
        `<@${ALICE.id}> is now an admin and can use chat, web search, files, reminders, knowledge, status and agents.`,
      );
      expect(entryOf(ALICE)).toMatchObject({ level: 'admin', dailyQuestions: null, expiresAt: null });
    });

    test('lets everyone with a role in', async () => {
      await start();
      expect(await isAnswered(BOB)).toBe(false);

      const added = await owner.run('access add', { who: world.staffRole, level: 'member' });

      expect(added.content).toContain(`Everyone with <@&${world.staffRole.id}> is now a member`);
      expect(await isAnswered(BOB, [world.staffRole.id])).toBe(true);
      expect(await isAnswered(BOB, [])).toBe(false);
    });

    test('says why a role can make no admins, and why @everyone can have no entry', async () => {
      await start();

      const admins = await owner.run('access add', { who: world.staffRole, level: 'admin' });
      const everyone = await owner.run('access add', { who: { ...world.staffRole, id: world.guild.id }, level: 'member' });

      expect(admins.content).toContain('whoever may hand out roles in Discord could otherwise make admins');
      expect(everyone.content).toContain('@everyone is every member of the server');
      expect(entries()).toEqual([]);
      const edited = await owner.run('access edit', { who: { ...world.staffRole, id: world.guild.id } });
      expect(edited.content).toContain('@everyone is every member of the server');
      expect(edited.embeds).toEqual([]);
    });
  });

  describe('opened', () => {
    test('shows someone without an entry, for whom only a level can be chosen or a block set', async () => {
      await start();

      await owner.run('access edit', { who: ALICE });

      expect(panel().embeds[0]?.description).toBe(`<@${ALICE.id}>`);
      expect(field('Level')).toContain('None');
      expect(field('What they may do')).not.toContain('✅');
      expect(field('What decides')).toContain('Nothing.');
      expect(usable()).toEqual(['level', 'block']);
      await owner.choose(control('level', ALICE), 'member');
      expect(await isAnswered(ALICE)).toBe(true);
      expect(usable()).toEqual(['level', 'permissions', 'limit', 'time', 'block', 'remove']);
    });

    test('is the same from the menu of a person', async () => {
      await start();
      await allow(person(ALICE), { level: 'member' });
      const typed = panel(await open(ALICE));

      const used = await owner.use('Manage access', ALICE);

      expect(used.ephemeral).toBe(true);
      expect(panel().id).not.toBe(typed.id);
      expect({ ...panel(), id: '' }).toEqual({ ...typed, id: '' });
    });

    test('says all there is to know about an entry, with small print where it differs from the level', async () => {
      await start();
      const expiresAt = NOON + DAY;
      await allow(person(ALICE), { level: 'admin', withheld: ['agents'], dailyQuestions: 10, expiresAt });

      await open(ALICE);

      expect(panel().embeds[0]?.fields).toEqual([
        { name: 'Level', value: 'Admin' },
        {
          name: 'What they may do',
          value:
            '✅ Chat\n✅ Web search\n✅ Files\n✅ Reminders\n✅ Knowledge\n✅ Status\n— Agents\n-# Not as their level: admins have this.',
        },
        { name: 'Questions a day', value: '10, 0 used today' },
        { name: 'How long', value: `Until <t:${expiresAt / 1000}:F>, <t:${expiresAt / 1000}:R>` },
        { name: 'Set by', value: `<@${OWNER.id}>, <t:${NOON / 1000}:f>` },
        { name: 'What decides', value: 'Their own entry, whatever roles they have.' },
      ]);
    });

    test('names the role that decides for someone without an entry of their own', async () => {
      await start();
      await allow(staff(), { level: 'member', dailyQuestions: 5 });

      await open(BOB);

      expect(field('Level')).toBe('Member, by role');
      expect(field('What decides')).toContain(`Only the role <@&${world.staffRole.id}>`);
      expect(field('Questions a day')).toBe('5, 0 used today');
    });

    test('has nothing to use for the owner', async () => {
      await start();

      await open(OWNER);

      expect(field('What decides')).toContain('DISCORD_OWNER_ID');
      expect(usable()).toEqual([]);
    });

    test('works for someone who has left the server, whose entry still counts when they come back', async () => {
      await start();
      await allow(person(ALICE), { level: 'member' });
      world.server.leave(ALICE);

      await open(ALICE);
      expect(field('What decides')).toContain('They are not in this server');
      await owner.choose(control('limit', ALICE), '5');
      expect(entryOf(ALICE)?.dailyQuestions).toBe(5);
      await owner.press('Remove');

      expect(entryOf(ALICE)).toBeUndefined();
      expect(panel().content).toContain('they may not use the bot');
    });
  });

  describe('for a person', () => {
    test('the level opens and closes what it gives, at once', async () => {
      await start();
      await allow(person(ALICE), { level: 'member', dailyQuestions: 10 });
      const alice = world.as(ALICE);
      await open(ALICE);

      await owner.choose(control('level', ALICE), 'admin');
      expect(panel().content).toContain('is now an admin');
      expect((await alice.run('agents')).content).toContain('No agent has been started');
      expect(entryOf(ALICE)?.dailyQuestions).toBe(10);

      await owner.choose(control('level', ALICE), 'member');
      expect((await alice.run('agents')).content).toContain('takes the permission "Status"');
    });

    test('nobody made a member again keeps what they were given on their own before', async () => {
      await start();
      await allow(person(ALICE), { level: 'member', granted: ['status', 'agents'], withheld: ['web'] });
      await open(ALICE);

      await owner.choose(control('level', ALICE), 'admin');
      expect(entryOf(ALICE)).toMatchObject({ level: 'admin', granted: [], withheld: ['web'] });
      await owner.choose(control('level', ALICE), 'member');

      expect(entryOf(ALICE)).toMatchObject({ level: 'member', granted: [], withheld: ['web'] });
    });

    test('what a member does not have anyway is not noted as taken away from them', async () => {
      await start();
      await allow(person(ALICE), { level: 'admin', withheld: ['web', 'agents'] });
      await open(ALICE);

      await owner.choose(control('level', ALICE), 'member');

      expect(entryOf(ALICE)).toMatchObject({ level: 'member', withheld: ['web'] });
    });

    test('single permissions are taken and given, Agents together with Status', async () => {
      await start();
      await allow(person(ALICE), { level: 'member' });
      const actor = { id: ALICE.id, roleIds: [] };
      const may = (): string[] => [...(world.services.access.standing(actor)?.permissions ?? [])];
      const permissions = control('permissions', ALICE);
      await open(ALICE);
      expect(panel().selects[1]?.options.map(({ value }) => value)).toEqual([
        'web',
        'files',
        'reminders',
        'knowledge',
        'status',
        'agents',
      ]);

      await owner.choose(permissions, ['files', 'reminders']);
      expect(may()).toEqual(['chat', 'files', 'reminders']);
      await owner.choose(permissions, ['files', 'reminders', 'agents']);
      expect(may()).toEqual(['chat', 'files', 'reminders', 'status', 'agents']);
      expect((await world.as(ALICE).run('spawn', { task: 'x' })).content).toContain('Start a Malachite agent');
      await owner.choose(permissions, ['files', 'reminders', 'agents']);
      expect(may()).toEqual(['chat', 'files', 'reminders']);
      await owner.choose(permissions, []);
      expect(may()).toEqual(['chat']);
      expect(await isAnswered(ALICE)).toBe(true);
    });

    test('Agents is not offered while a Malachite agent answers the owner, and the panel says whose it is', async () => {
      await start({ replyAgent: fakeAgent().options });
      await allow(person(BOB), { level: 'admin' });

      await open(BOB);

      expect(panel().selects[1]?.options.map(({ value }) => value)).not.toContain('agents');
      expect(field('What they may do')).toContain('— Agents\n-# Yours alone while a Malachite agent answers you.');
      await owner.choose(control('permissions', BOB), 'agents', { forged: true });
      expect(entryOf(BOB)).toMatchObject({ level: 'admin', granted: [], withheld: [] });
    });

    test('the daily limit counts from the next question on, and can be lifted', async () => {
      await start();
      await allow(person(ALICE), { level: 'member' });
      for (let i = 0; i < 5; i++) await isAnswered(ALICE);
      await open(ALICE);

      await owner.choose(control('limit', ALICE), '5');
      expect(field('Questions a day')).toBe('5, 5 used today');
      await isAnswered(ALICE);
      expect(world.sent().at(-1)?.content).toContain('used up for today');
      await owner.choose(control('limit', ALICE), 'none');
      await isAnswered(ALICE);

      expect(world.sent().at(-1)?.content).toBe('Hello.');
    });

    test.each([
      ['1h', HOUR],
      ['1d', DAY],
      ['7d', 7 * DAY],
      ['30d', 30 * DAY],
    ])('the time %s lets them in until then and no longer, and always is for good', async (duration, length) => {
      await start();
      await allow(person(ALICE), { level: 'member' });
      await open(ALICE);

      await owner.choose(control('time', ALICE), duration);
      expect(entryOf(ALICE)?.expiresAt).toBe(NOON + length);
      now = NOON + length - 1;
      expect(await isAnswered(ALICE)).toBe(true);
      await owner.choose(control('time', ALICE), 'always');
      now = NOON + length;
      expect(await isAnswered(ALICE)).toBe(true);
      await owner.choose(control('time', ALICE), duration);
      now += length;

      expect(await isAnswered(ALICE)).toBe(false);
    });

    test('Block keeps them out whatever roles they have, for good or for a time, and Unblock leaves it to the roles', async () => {
      await start();
      await allow(staff(), { level: 'member' });
      await allow(person(BOB), { level: 'admin', expiresAt: NOON + HOUR });
      await open(BOB);

      await owner.press('Block');
      expect(panel().content).toBe(`<@${BOB.id}> is blocked now, whatever roles they have.`);
      // What they had was to end soon. That is no reason for the block to end.
      expect(entryOf(BOB)).toMatchObject({ level: 'blocked', expiresAt: null });
      expect(await isAnswered(BOB, [world.staffRole.id])).toBe(false);
      expect(usable()).toEqual(['time', 'unblock']);
      await owner.choose(control('time', BOB), '1h');
      expect(entryOf(BOB)).toMatchObject({ level: 'blocked', expiresAt: NOON + HOUR });
      await owner.press('Unblock');

      expect(entryOf(BOB)).toBeUndefined();
      expect(panel().content).toContain(`the role <@&${world.staffRole.id}> still lets them in`);
      expect(await isAnswered(BOB, [world.staffRole.id])).toBe(true);
      expect(await isAnswered(BOB, [])).toBe(false);
    });

    test('Remove says that a role still lets them in, and nobody else', async () => {
      await start();
      await allow(staff(), { level: 'member' });
      await allow(person(BOB), { level: 'admin' });
      await allow(person(ALICE), { level: 'admin' });

      await open(BOB);
      await owner.press('Remove');
      expect(panel().content).toContain(`the role <@&${world.staffRole.id}> still lets them in`);
      await open(ALICE);
      await owner.press('Remove');

      expect(panel().content).toBe(`Nothing lets <@${ALICE.id}> in now, so they may not use the bot.`);
      expect(await isAnswered(ALICE)).toBe(false);
    });

    test('a change drops what waits for their button', async () => {
      await start();
      await allow(person(BOB), { level: 'admin' });
      await world.as(BOB).run('spawn', { task: 'fix it' });
      await open(BOB);

      await owner.choose(control('limit', BOB), '5');

      expect((await world.as(BOB).press('Spawn')).followups[0]?.content).toContain('expired');
    });
  });

  test('for a role has only what a role can give, and its changes count for whoever has it', async () => {
    await start();
    await open(world.staffRole);
    const id = (name: string): string => control(name, world.staffRole, 'role');
    const bob = { id: BOB.id, roleIds: [world.staffRole.id] };
    expect(panel().selects[0]?.options.map(({ value }) => value)).toEqual(['member']);
    expect(panel().selects[1]?.options.map(({ value }) => value)).toEqual(['web', 'files', 'reminders']);
    expect(panel().buttons.map(({ label }) => label)).toEqual(['Remove']);

    await owner.choose(id('level'), 'member');
    await owner.choose(id('permissions'), ['files']);
    await owner.choose(id('limit'), '25');
    await owner.choose(id('time'), '1d');
    expect(world.services.access.standing(bob)).toMatchObject({
      permissions: new Set(['chat', 'files']),
      dailyQuestions: 25,
      expiresAt: NOON + DAY,
    });
    expect(field('Questions a day')).toBe('25 for each person');
    await owner.press('Remove');

    expect(world.services.access.standing(bob)).toBeUndefined();
    expect(panel().content).toBe(`<@&${world.staffRole.id}> lets nobody in now.`);
  });

  test('for a role that is gone can only remove its entry', async () => {
    await start();
    const gone = { ...world.staffRole, id: '900000000000000777' };
    await allow({ kind: 'role', id: gone.id, guildId: world.guild.id }, { level: 'member' });

    await open(gone);
    expect(field('What decides')).toContain('gone from the server');
    expect(usable()).toEqual(['remove']);
    const refused = await owner.choose(control('limit', gone, 'role'), '5', { forged: true });
    expect(refused.followups[0]?.content).toContain('no such role');
    expect(entryOf(gone)?.dailyQuestions).toBeNull();
    await owner.press('Remove');

    expect(entries()).toEqual([]);
  });

  describe('open twice', () => {
    test('never undoes a change made on the other one', async () => {
      await start();
      await allow(person(ALICE), { level: 'member' });
      const [first, second] = [await open(ALICE), await open(ALICE)];
      const choose = (name: string, values: string | string[], messageId: string): Promise<unknown> =>
        owner.choose(control(name, ALICE), values, { messageId });

      await choose('limit', '10', first);
      await choose('permissions', ['files', 'reminders'], first);
      await choose('time', '1d', second);
      // The second panel still shows Web search as chosen, and sends it along.
      await choose('level', 'admin', first);
      expect(entryOf(ALICE)).toMatchObject({ level: 'admin', withheld: ['web'], dailyQuestions: 10, expiresAt: NOON + DAY });
      expect(field('Questions a day', panel(second))).toBe('10, 0 used today');
    });

    test('changes only the permission that was ticked, not those that changed since', async () => {
      await start();
      await allow(person(ALICE), { level: 'member' });
      const [first, second] = [await open(ALICE), await open(ALICE)];

      await owner.choose(control('permissions', ALICE), ['files', 'reminders'], { messageId: first });
      await owner.choose(control('permissions', ALICE), ['web', 'files', 'reminders', 'knowledge'], { messageId: second });

      expect(entryOf(ALICE)).toMatchObject({ granted: ['knowledge'], withheld: ['web'] });
    });

    test('keeps both of two changes at the same moment', async () => {
      await start();
      await allow(person(ALICE), { level: 'member' });
      const [first, second] = [await open(ALICE), await open(ALICE)];

      await Promise.all([
        owner.choose(control('limit', ALICE), '10', { messageId: first }),
        owner.choose(control('time', ALICE), '1d', { messageId: second }),
        owner.choose(control('permissions', ALICE), ['web', 'files'], { messageId: second }),
      ]);

      expect(entryOf(ALICE)).toMatchObject({ dailyQuestions: 10, expiresAt: NOON + DAY, withheld: ['reminders'] });
    });

    test.each([
      ['remove', undefined],
      ['level', 'admin'],
      ['limit', '5'],
      ['permissions', 'web'],
      ['time', '1h'],
    ])('leaves a block set on the other one as it is, and for good: %s', async (name, value) => {
      await start();
      await allow(staff(), { level: 'member' });
      await allow(person(BOB), { level: 'admin' });
      const [first, second] = [await open(BOB), await open(BOB)];
      await owner.press('Block', { messageId: first });

      const customId = control(name, BOB, 'user', second);
      const used = value
        ? await owner.choose(customId, value, { messageId: second })
        : await owner.press(customId, { messageId: second });

      expect(used.followups[0]?.content).toContain('They are blocked.');
      expect(entryOf(BOB)).toMatchObject({ level: 'blocked', expiresAt: null });
      now += HOUR;
      expect(await isAnswered(BOB, [world.staffRole.id])).toBe(false);
      // The panel shows the block by now, so what is chosen on it from here on is meant for that.
      expect(usable(panel(second))).toEqual(['time', 'unblock']);
      await owner.choose(control('time', BOB, 'user', second), '1d', { messageId: second });
      expect(entryOf(BOB)).toMatchObject({ level: 'blocked', expiresAt: now + DAY });
    });

    test('puts no end that was meant for a block to what they were given on the other one', async () => {
      await start();
      await allow(person(ALICE), { level: 'blocked' });
      const second = await open(ALICE);
      await owner.run('access add', { who: ALICE, level: 'admin' });

      const used = await owner.choose(control('time', ALICE, 'user', second), '1h', { messageId: second });

      expect(used.followups[0]?.content).toContain('They are not blocked any more.');
      expect(entryOf(ALICE)).toMatchObject({ level: 'admin', expiresAt: null });
    });

    test('makes no entry without a limit and an end out of another level for one that had both', async () => {
      await start();
      await allow(person(ALICE), { level: 'member', dailyQuestions: 5, expiresAt: NOON + HOUR });
      await open(ALICE);
      now = NOON + HOUR;

      const used = await owner.choose(control('level', ALICE), 'admin');

      expect(used.followups[0]?.content).toBe('The entry is gone by now. Choose a level again to make a new one.');
      expect(entries()).toEqual([]);
      expect(usable()).toEqual(['level', 'block']);
      await owner.choose(control('level', ALICE), 'admin');
      expect(entryOf(ALICE)).toMatchObject({ level: 'admin', dailyQuestions: null, expiresAt: null });
    });

    test('takes nothing away with Unblock once the block was replaced on the other one', async () => {
      await start();
      await allow(person(ALICE), { level: 'blocked' });
      const second = await open(ALICE);
      await owner.run('access add', { who: ALICE, level: 'admin' });

      const used = await owner.press('Unblock', { messageId: second });

      expect(used.followups[0]?.content).toBe('They are not blocked any more.');
      expect(entryOf(ALICE)?.level).toBe('admin');
      expect(usable(panel(second))).toContain('block');
    });

    test('gives nobody an entry again who was removed on the other one', async () => {
      await start();
      await allow(person(ALICE), { level: 'member' });
      const [first, second] = [await open(ALICE), await open(ALICE)];
      await owner.press('Remove', { messageId: first });

      const used = await owner.choose(control('limit', ALICE), '5', { messageId: second });

      expect(used.followups[0]?.content).toBe('There is no entry to change. Choose a level first.');
      expect(entries()).toEqual([]);
      expect(usable(panel(second))).toEqual(['level', 'block']);
    });
  });

  describe('while Discord is slow to say who somebody is', () => {
    test('counts what was chosen last, and not whoever was looked up last', async () => {
      await start();
      await allow(person(ALICE), { level: 'member' });
      await open(ALICE);
      const slow = world.bot.rest.gateNext(Routes.fetchMember);

      const first = owner.choose(control('level', ALICE), 'admin');
      await slow.hit;
      await owner.choose(control('level', ALICE), 'member');
      slow.release();
      await first;

      expect(entryOf(ALICE)?.level).toBe('member');
      expect(field('Level')).toBe('Member');
    });

    test('takes back what is ticked and unticked again before the panel shows it', async () => {
      await start();
      await allow(person(ALICE), { level: 'member' });
      await open(ALICE);
      const permissions = control('permissions', ALICE);
      const slow = world.bot.rest.gateNext(Routes.fetchMember);

      const first = owner.choose(permissions, ['web', 'files', 'reminders', 'knowledge', 'agents']);
      await slow.hit;
      expect(world.services.access.can({ id: ALICE.id, roleIds: [] }, 'agents')).toBe(true);
      await owner.choose(permissions, ['web', 'files', 'reminders']);
      slow.release();
      await first;

      // Status came along with Agents and stays, as it does when Agents is unticked later.
      expect(entryOf(ALICE)).toMatchObject({ granted: ['status'], withheld: [] });
    });

    test('blocks at once', async () => {
      await start({ allowed: [[ALICE, 'member']] });
      await open(ALICE);
      const slow = world.bot.rest.gateNext(Routes.fetchMember);

      const pressed = owner.press('Block');
      await slow.hit;
      expect(entryOf(ALICE)?.level).toBe('blocked');
      slow.release();
      await pressed;

      expect(panel().content).toBe(`<@${ALICE.id}> is blocked now, whatever roles they have.`);
    });
  });

  describe('used by somebody else', () => {
    test.each(CONTROLS)('changes nothing with %s, tells members and admins why and strangers nothing', async (name, value) => {
      await start({
        allowed: [
          [ALICE, 'member'],
          [BOB, 'admin'],
        ],
      });
      const before = entries();
      for (const user of [ALICE, BOB, STRANGER]) {
        const someone = world.as(user);
        for (const target of [user, BOB]) {
          const id = control(name, target);
          const used = value
            ? await someone.choose(id, value, { forged: true })
            : await someone.press(id, { forged: true });
          expect(used.content).toBe(user === STRANGER ? undefined : 'Only the owner of this bot may do that.');
          expect(used.ephemeral).toBe(user !== STRANGER);
          expect(used.deferred || used.deferredUpdate).toBe(false);
        }
      }

      expect(entries()).toEqual(before);
    });

    test('is not opened for members, admins or strangers', async () => {
      await start({
        allowed: [
          [ALICE, 'member'],
          [BOB, 'admin'],
        ],
      });

      for (const user of [ALICE, BOB, STRANGER]) {
        const someone = world.as(user);
        const tries = [await someone.run('access edit', { who: user }), await someone.use('Manage access', user)];
        for (const { content, embeds } of tries) {
          expect(content).toBe(user === STRANGER ? undefined : 'Only the owner of this bot may do that.');
          expect(embeds).toEqual([]);
        }
      }
    });
  });

  test.each([
    ['a menu for nobody', 'access:level:user', 'admin'],
    ['a person who is none', 'access:level:user:abc:none', 'admin'],
    ['a person Discord does not know', 'access:level:user:999999999999999999:none', 'admin'],
    ['something that is neither person nor role', `access:level:guild:${ALICE.id}:none`, 'admin'],
    ['a panel that says nothing of an entry', `access:level:user:${ALICE.id}`, 'admin'],
    ['a panel that shows what there is not', `access:level:user:${ALICE.id}:owner`, 'admin'],
    ['a level that is the owner\'s', ofAlice('level'), 'owner'],
    ['a block as a level', ofAlice('level'), 'blocked'],
    ['a permission without its menu', ofAlice('permissions'), 'knowledge'],
    ['a limit that is not offered', ofAlice('limit'), '7'],
    ['a limit that is no number', ofAlice('limit'), 'Infinity'],
    ['a time that is not offered', ofAlice('time'), '2h'],
    ['the owner', `access:level:user:${OWNER.id}:none`, 'member'],
    ['a button for nobody', 'access:remove:user::allowed', undefined],
    ['a button with more in it', `access:remove:user:${ALICE.id}:allowed:x`, undefined],
    ['the owner\'s block', `access:block:user:${OWNER.id}:none`, undefined],
  ])('changes nothing when what is sent is forged: %s', async (_, customId, value) => {
    await start({ allowed: [[ALICE, 'member']] });
    const before = entries();

    const used = value
      ? await owner.choose(customId, value, { forged: true })
      : await owner.press(customId, { forged: true });

    expect(used.followups[0]?.content).toBeTruthy();
    expect(used.followups[0]?.content).not.toContain('That failed');
    expect(entries()).toEqual(before);
  });

  test('gives a role nothing that is forged: no admin, no Status, no block, not for @everyone', async () => {
    await start();
    await allow(staff(), { level: 'member' });
    const before = entries();
    await open(world.staffRole);

    await owner.choose(control('level', world.staffRole, 'role'), 'admin', { forged: true });
    await owner.choose(control('permissions', world.staffRole, 'role'), ['web', 'status'], { forged: true });
    await owner.press(control('block', world.staffRole, 'role'), { forged: true });
    await owner.choose(control('level', world.guild, 'role'), 'member', { forged: true });

    expect(entries()).toEqual(before);
  });

  test('goes on working after a restart', async () => {
    await start();
    await allow(person(ALICE), { level: 'member' });
    await open(ALICE);

    await world.restart();
    await owner.choose(control('limit', ALICE), '5', { forged: true });

    expect(entryOf(ALICE)?.dailyQuestions).toBe(5);
  });

  test('says when a change could not be stored, and shows what counts', async () => {
    await start();
    await allow(person(ALICE), { level: 'member' });
    await open(ALICE);
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
    vi.spyOn(world.services.access, 'save').mockRejectedValueOnce(new Error('the disk is full'));

    const used = await owner.choose(control('limit', ALICE), '5');

    expect(used.followups.map(({ content }) => content)).toEqual(["That failed. The bot's log has the details."]);
    expect(logged).toHaveBeenCalledTimes(1);
    expect(panel().content).toBe('');
    expect(field('Questions a day')).toBe('No limit, 0 used today');
  });

  test('has the private channels follow, and says which could not', async () => {
    const { ManageChannels, ManageRoles, SendMessages } = PermissionFlagsBits;
    await start({ botPermissions: ManageChannels | ManageRoles | SendMessages });
    const { channelId } = await world.services.lucy.init(OWNER.id, world.guild.id);
    const isLetIn = (): boolean =>
      world.server.channel(channelId).permission_overwrites.some(({ id }) => id === ALICE.id);

    await open(ALICE);
    await owner.choose(control('level', ALICE), 'member');
    expect(isLetIn()).toBe(true);
    expect(panel().content).not.toContain('has not changed');
    vi.spyOn(world.services.lucy, 'secure').mockResolvedValue([channelId]);
    await owner.press('Remove');

    expect(panel().content).toContain(`Nothing lets <@${ALICE.id}> in now`);
    expect(panel().content).toContain(`Who can see <#${channelId}> has not changed: that takes the Manage Roles permission.`);
    expect(usable()).toEqual(['level', 'block']);
  });

  test('says which channels could not follow also when it cannot be shown itself', async () => {
    await start({ allowed: [[ALICE, 'member']] });
    await open(ALICE);
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
    vi.spyOn(world.services.lucy, 'secure').mockResolvedValue(['900000000000000777']);
    vi.spyOn(world.services.usage, 'today').mockRejectedValueOnce(new Error('the database is busy'));

    const { followups } = await owner.press('Block');

    expect(followups).toHaveLength(1);
    expect(followups[0]?.content).toMatch(
      /^That counts now, but I could not show it\. Look with \/access edit\.\nWho can see <#900000000000000777> has not changed/,
    );
    expect(logged).toHaveBeenCalledTimes(1);
    expect(entryOf(ALICE)?.level).toBe('blocked');
  });
});

/** The custom id of a control on the panel of Alice, for lists that are made before there is a server. */
function ofAlice(name: string): string {
  return `access:${name}:user:${ALICE.id}:allowed`;
}
