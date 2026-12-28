import { apiRole, type ApiRole, type ApiUser, Routes } from '@slipher/testing';
import { MessageFlags, PermissionFlagsBits } from 'seyfert';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { AccessChange, AccessSubject } from '../../src/access';
import { AUDIT_ACTIONS } from '../../src/models/auditEvent';
import { ALICE, BOB, OWNER, type Person, setup, STRANGER, type TestWorld } from '../fakeDiscord';
import { fakeAgent } from '../fakeReplyAgent';

const NOON = Date.UTC(2026, 5, 1, 12);
const HOUR = 60 * 60_000;
/** The longest number of a person or a role, and the longest number of questions that can be stored. */
const LONGEST_ID = 18_000_000_000_000_000_000n;
const MOST = 2 ** 31 - 1;
/** What Discord answers when something is wrong with it. */
const DOWN = { status: 500, message: 'Internal Server Error' };
/** Ways in which the answer to a change can fail once the change is made. */
const FAILURES: readonly (readonly [string, (world: TestWorld) => void])[] = [
  [
    'Discord does not say who it is about',
    ({ bot }): void => void bot.rest.fail(Routes.fetchMember, DOWN, { when: ({ route }) => route.endsWith(ALICE.id) }),
  ],
  [
    'what they used today cannot be read',
    ({ services }): void => void vi.spyOn(services.usage, 'today').mockRejectedValueOnce(new Error('the database is busy')),
  ],
  [
    'Discord does not take the answer',
    ({ bot }): void => void bot.rest.fail(Routes.editOriginalResponse, DOWN, { times: 1 }),
  ],
];

describe('what the owner asks of /access', () => {
  let world: TestWorld;
  let owner: Person;
  let now: number;

  const start = async (options: Parameters<typeof setup>[0] = {}): Promise<void> => {
    now = NOON;
    world = await setup({ now: () => now, allowed: [], ...options });
    owner = world.as(OWNER);
    world.model.state.answer = 'Hello.';
  };
  afterEach(() => world.close());

  const person = ({ id }: { id: string }): AccessSubject => ({ kind: 'user', id });
  const role = ({ id }: { id: string }, guildId: string = world.guild.id): AccessSubject => ({ kind: 'role', id, guildId });
  const allow = (subject: AccessSubject, change: AccessChange): Promise<unknown> =>
    world.services.access.save(OWNER.id, subject, change);
  /** The text of the embeds of the latest answer that only the owner sees. */
  const lines = (): string[] => (owner.sees().at(-1)?.embeds ?? []).flatMap(({ description }) => description.split('\n'));
  const footer = (): string | undefined => owner.sees().at(-1)?.embeds[0]?.footer?.text;
  const buttons = (): string[] => (owner.sees().at(-1)?.buttons ?? []).map(({ label }) => label);
  const field = (name: string): string | undefined =>
    owner.sees().at(-1)?.embeds[0]?.fields.find((one) => one.name === name)?.value;
  /** The texts the bot shows to the owner alone. */
  const told = (): string[] =>
    owner.sees().flatMap(({ content, flags }) => (content && flags & MessageFlags.Ephemeral ? [content] : []));

  describe('to remove', () => {
    const remove = async (who: ApiUser | ApiRole): Promise<string | undefined> =>
      (await owner.run('access remove', { who })).content;

    test('says that somebody may no longer use the bot, which is then so', async () => {
      await start({ allowed: [[ALICE, 'member']] });

      expect(await remove(ALICE)).toBe(`<@${ALICE.id}> may no longer use the bot.`);

      await world.post('hi', { author: ALICE, mention: true });
      expect(world.sent()).toEqual([]);
    });

    test('says that a role still lets them in, which it then does', async () => {
      await start({ allowed: [[BOB, 'admin']] });
      await allow(role(world.staffRole), { level: 'member' });

      const said = await remove(BOB);

      expect(said).toBe(
        `<@${BOB.id}> has no entry of their own any more, but the role <@&${world.staffRole.id}> still lets them in. Block them to keep them out.`,
      );
      await world.post('hi', { author: BOB, mention: true, roles: [world.staffRole.id] });
      expect(world.sent()).toHaveLength(1);
    });

    test('says that lifting a block lets nobody in by itself, and when a role does', async () => {
      await start();
      await allow(person(ALICE), { level: 'blocked' });
      await allow(person(BOB), { level: 'blocked' });
      await allow(role(world.staffRole), { level: 'member' });

      expect(await remove(ALICE)).toBe(
        `<@${ALICE.id}> is no longer blocked, but nothing lets them in either. Add them if they should use the bot.`,
      );
      expect(await remove(BOB)).toBe(`<@${BOB.id}> is no longer blocked, and the role <@&${world.staffRole.id}> lets them in.`);
    });

    test('says so when there was nothing to remove', async () => {
      await start();
      await allow(role(world.staffRole), { level: 'member' });

      expect(await remove(ALICE)).toBe(`<@${ALICE.id}> was not on the list.`);
      expect(await remove(BOB)).toContain('had no entry of their own, but the role');
      expect(await remove(world.staffRole)).toBe(
        `<@&${world.staffRole.id}> lets nobody in any more. Who has an entry of their own keeps it.`,
      );
      expect(await remove(world.staffRole)).toBe(`<@&${world.staffRole.id}> had no entry.`);
    });

    test('promises nothing about another server, where a role can let them in', async () => {
      await start({ allowed: [[ALICE, 'member']] });
      await allow(role({ id: '900000000000000777' }, '650000000000000001'), { level: 'member' });

      expect(await remove(ALICE)).toBe(
        `<@${ALICE.id}> may no longer use the bot. In another server, a role may still let them in.`,
      );
    });

    test('works for someone who has left the server', async () => {
      await start({ allowed: [[ALICE, 'member']] });
      world.server.leave(ALICE);

      expect(await remove(ALICE)).toBe(`<@${ALICE.id}> may no longer use the bot.`);
      expect(world.services.access.levelOf(ALICE.id)).toBeUndefined();
    });
  });

  test('to block keeps somebody out for as long as it was said, whatever roles they have', async () => {
    await start({ allowed: [[BOB, 'admin']] });
    await allow(role(world.staffRole), { level: 'member' });
    const isAnswered = async (): Promise<boolean> => {
      const before = world.sent().length;
      await world.post('hi', { author: BOB, mention: true, roles: [world.staffRole.id] });
      return world.sent().length > before;
    };

    const { content } = await owner.run('access block', { who: BOB, for: '1h' });

    expect(content).toBe(`<@${BOB.id}> is blocked now, whatever roles they have, until <t:${(NOON + HOUR) / 1000}:F>.`);
    expect(buttons()).toEqual(['Unblock', 'Remove']);
    expect(await isAnswered()).toBe(false);
    now = NOON + HOUR;
    expect(await isAnswered()).toBe(true);
    await owner.run('access block', { who: BOB });
    now = NOON + 1000 * HOUR;
    expect(await isAnswered()).toBe(false);
    expect((await owner.run('access block', { who: OWNER })).content).toContain('DISCORD_OWNER_ID');
  });

  describe('to list', () => {
    test('shows admins first, then members, roles and who is blocked, with limits, times and what they used today', async () => {
      await start();
      await allow(person(STRANGER), { level: 'blocked', expiresAt: NOON + HOUR });
      await allow(role(world.staffRole), { level: 'member', dailyQuestions: 5 });
      await allow(role({ id: '900000000000000777' }, '650000000000000001'), { level: 'member' });
      await allow(person(ALICE), { level: 'member', granted: ['knowledge'], withheld: ['web'], dailyQuestions: 10 });
      await allow(person(BOB), { level: 'admin' });
      await world.post('hi', { author: ALICE, mention: true });

      const { ephemeral } = await owner.run('access list');

      expect(ephemeral).toBe(true);
      expect(lines()).toEqual([
        '**Admins**',
        `<@${BOB.id}>: admin`,
        '**Members**',
        `<@${ALICE.id}>: member · with knowledge · without web search · 10 a day · 1 used today`,
        '**Roles**',
        `<@&${world.staffRole.id}>: member · 5 a day`,
        '<@&900000000000000777>: member · in another server',
        '**Blocked**',
        `<@${STRANGER.id}>: blocked · until <t:${(NOON + HOUR) / 1000}:f>`,
      ]);
      expect(footer()).toBe('5 entries');
      expect(buttons()).toEqual([]);
    });

    test('says so when there is nobody', async () => {
      await start();

      expect((await owner.run('access list')).content).toBe('Nobody but you. Add someone with /access add.');
    });

    test('turns the pages of 45 entries as long as they can be', async () => {
      await start();
      const everything: AccessChange = {
        level: 'member',
        granted: ['knowledge', 'status', 'agents'],
        withheld: ['web', 'files', 'reminders'],
        dailyQuestions: MOST,
        expiresAt: NOON + 1_000_000 * HOUR,
      };
      const ids = Array.from({ length: 45 }, (_, i) => String(LONGEST_ID + BigInt(i)));
      for (const id of ids) await allow(person({ id }), { ...everything });
      const listed = (): string[] => lines().flatMap((line) => /^<@(\d+)>/.exec(line)?.[1] ?? []);

      await owner.run('access list');
      expect(listed()).toEqual(ids.slice(0, 20));
      expect(footer()).toBe('Page 1 of 3, 45 entries');
      expect(buttons()).toEqual(['Next']);
      await owner.press('Next');
      expect(listed()).toEqual(ids.slice(20, 40));
      expect(buttons()).toEqual(['Previous', 'Next']);
      await owner.press('Next');
      expect(listed()).toEqual(ids.slice(40));
      expect(buttons()).toEqual(['Previous']);

      // By the time a button is pressed there can be fewer pages.
      await owner.press('Previous');
      for (const id of ids.slice(15)) await world.services.access.remove(OWNER.id, person({ id }));
      await owner.press('Next');
      expect(listed()).toEqual(ids.slice(0, 15));
      expect(footer()).toBe('15 entries');
    });
  });

  describe('to check', () => {
    test('says for each thing which of two roles gives it, and what none can give', async () => {
      await start();
      const other = apiRole({ name: 'readers' });
      await allow(role(world.staffRole), { level: 'member', withheld: ['web', 'reminders'], dailyQuestions: 5 });
      await allow(role(other), { level: 'member', withheld: ['reminders'], dailyQuestions: 10 });
      world.server.setRoles(BOB, [world.staffRole.id, other.id]);

      const { ephemeral } = await owner.run('access check', { who: BOB });

      expect(ephemeral).toBe(true);
      const [staff, readers] = [`<@&${world.staffRole.id}>`, `<@&${other.id}>`];
      expect(lines()).toEqual([
        `<@${BOB.id}>`,
        `✅ **Chat**: the roles ${staff} and ${readers} give it.`,
        `✅ **Web search**: the role ${readers} gives it.`,
        `✅ **Files**: the roles ${staff} and ${readers} give it.`,
        `— **Reminders**: the roles ${staff} and ${readers} do not give it.`,
        '— **Knowledge**: no role can give it, only an entry of their own.',
        '— **Status**: no role can give it, only an entry of their own.',
        '— **Agents**: no role can give it, only an entry of their own.',
      ]);
      expect(field('What decides')).toContain('Together they give all their permissions and the highest limit.');
      expect(field('Questions a day')).toBe('10, 0 used today');
    });

    test('says what an entry of their own gives, adds and takes away', async () => {
      await start();
      await allow(person(ALICE), { level: 'member', granted: ['knowledge'], withheld: ['web'] });

      await owner.run('access check', { who: ALICE });

      expect(lines().slice(1)).toEqual([
        '✅ **Chat**: every entry gives it.',
        '— **Web search**: it was taken away in their own entry.',
        '✅ **Files**: their own entry makes them a member, and that includes it.',
        '✅ **Reminders**: their own entry makes them a member, and that includes it.',
        '✅ **Knowledge**: it was added to their own entry.',
        '— **Status**: their own entry makes them a member, and that does not include it.',
        '— **Agents**: their own entry makes them a member, and that does not include it.',
      ]);
    });

    test('says that a block, nothing at all, being the owner or the Malachite agent is why', async () => {
      await start({ replyAgent: fakeAgent().options });
      await allow(person(ALICE), { level: 'blocked' });
      await allow(person(BOB), { level: 'admin' });

      await owner.run('access check', { who: ALICE });
      expect(lines().slice(1).every((line) => line.startsWith('— ') && line.endsWith(': they are blocked.'))).toBe(true);
      await owner.run('access check', { who: STRANGER });
      expect(lines()[1]).toBe('— **Chat**: nothing gives it to them.');
      await owner.run('access check', { who: OWNER });
      expect(lines().slice(1).every((line) => line.startsWith('✅ ') && line.endsWith(': you are the owner.'))).toBe(true);
      await owner.run('access check', { who: BOB });
      expect(lines().at(-1)).toBe('— **Agents**: it is yours alone while a Malachite agent answers you.');
    });

    test('fits in a message for someone with 60 roles that each let them in', async () => {
      await start();
      const roles = Array.from({ length: 60 }, (_, i) => ({ id: String(LONGEST_ID + BigInt(i)) }));
      for (const one of roles) await allow(role(one), { level: 'member' });
      world.server.setRoles(BOB, roles.map(({ id }) => id));

      await owner.run('access check', { who: BOB });
      expect(lines()[1]).toMatch(/<@&\d+> and 55 more give it\.$/);
      await owner.run('access edit', { who: BOB });

      expect(field('What decides')).toContain('and 55 more');
    });
  });

  describe('for the log', () => {
    test('shows the latest 25 of 30 changes in sentences, and the older ones with a button', async () => {
      await start();
      for (let i = 1; i <= 30; i++) {
        now = NOON + i * 1000;
        await allow(person(ALICE), { level: 'member', dailyQuestions: i });
      }
      const line = (i: number): string =>
        `<t:${NOON / 1000 + i}:f> <@${OWNER.id}> changed the entry of <@${ALICE.id}>: member; questions a day: ${i}`;

      const { ephemeral } = await owner.run('access log');

      expect(ephemeral).toBe(true);
      expect(lines()).toEqual(Array.from({ length: 25 }, (_, i) => line(30 - i)));
      expect(buttons()).toEqual(['Older']);
      await owner.press('Older');
      expect(lines()).toEqual([
        ...[5, 4, 3, 2].map(line),
        `<t:${NOON / 1000 + 1}:f> <@${OWNER.id}> gave <@${ALICE.id}> an entry: member; questions a day: 1`,
      ]);
      expect(buttons()).toEqual(['Newer']);
      await owner.press('Newer');
      expect(lines()).toHaveLength(25);
    });

    test('says what was done on the owner\'s computer, with nothing in it that formats or hides', async () => {
      await start();
      const deeds = [
        ['ran', 'bash', 'echo `hi`\n\nls'],
        ['ran', 'mlc', 'mlc agent status'],
        ['ran', 'post_message', '{"text":"go on"}'],
        ['started', 'kid-1', 'fix the bug'],
        ['pushed', 'demo', ''],
        ['approved', 'run a command', 'npm test'],
        ['denied', 'run a command', 'rm\u202e x'],
      ] as const;
      for (const [action, subject, detail] of deeds) {
        await world.services.audit.record({ actorId: OWNER.id, action, subject, detail });
      }

      await owner.run('access log');

      const by = `<t:${NOON / 1000}:f> <@${OWNER.id}>`;
      expect(lines().reverse()).toEqual([
        `${by} ran in the shell: \`echo 'hi' ls\``,
        `${by} ran a command of Malachite: \`mlc agent status\``,
        `${by} used the tool \`post_message\`: \`{"text":"go on"}\``,
        `${by} started the agent \`kid-1\`: \`fix the bug\``,
        `${by} pushed \`demo\`.`,
        `${by} allowed the agent to \`run a command\`: \`npm test\``,
        `${by} did not allow the agent to \`run a command\`: \`rm\\u202e x\``,
      ]);
    });

    test('says so when nothing is recorded', async () => {
      await start();

      expect((await owner.run('access log')).content).toBe('Nothing is recorded yet.');
    });

    test('fits in a message however long the records are, and cuts no time of an entry', async () => {
      await start();
      const subject = person({ id: String(LONGEST_ID) });
      const longest: AccessChange = {
        level: 'member',
        granted: ['knowledge', 'status', 'agents'],
        withheld: ['web', 'files', 'reminders'],
        dailyQuestions: MOST,
        expiresAt: NOON + 1_000_000 * HOUR,
      };
      for (let i = 0; i < 26; i++) await allow(subject, longest);
      await owner.run('access log');
      expect(lines()).toHaveLength(25);
      for (const line of lines()) expect(line).toMatch(/until <t:\d+:F>$/);

      for (let i = 0; i < 26; i++) {
        await world.services.audit.record({
          actorId: String(LONGEST_ID),
          action: AUDIT_ACTIONS[3 + (i % 5)] ?? 'ran',
          subject: '😀'.repeat(400),
          detail: '`😀\n'.repeat(400),
        });
      }
      await owner.run('access log');

      expect(lines()).toHaveLength(25);
      expect(Math.max(...lines().map((line) => line.length))).toBeLessThanOrEqual(230);
    });
  });

  test('turns pages for nobody else, and for nothing that is forged', async () => {
    await start({
      allowed: [
        [ALICE, 'member'],
        [BOB, 'admin'],
      ],
    });

    for (const customId of ['access:list:0', 'access:log:0']) {
      for (const user of [ALICE, BOB, STRANGER]) {
        const { content, embeds, messages } = await world.as(user).press(customId, { forged: true });
        expect(content).toBe(user === STRANGER ? undefined : 'Only the owner of this bot may do that.');
        expect(embeds).toEqual([]);
        expect(messages).toHaveLength(user === STRANGER ? 0 : 1);
      }
    }
    for (const customId of ['access:list:-1', 'access:list:x', 'access:log:', 'access:log:1:2', 'access:log:9999999']) {
      const { followups } = await owner.press(customId, { forged: true });
      expect(followups[0]?.content, customId).toContain('out of date');
    }
    expect((await owner.press('access:log:99999', { forged: true })).content).toBe('Nothing older is recorded.');
  });

  test('for each part of the command is refused to members and admins, and strangers hear nothing', async () => {
    await start({
      allowed: [
        [ALICE, 'member'],
        [BOB, 'admin'],
      ],
    });
    const before = world.services.access.list(OWNER.id);
    const tries = [
      ['access add', { who: STRANGER, level: 'admin' }],
      ['access edit', { who: ALICE }],
      ['access remove', { who: ALICE }],
      ['access block', { who: BOB }],
      ['access list', {}],
      ['access check', { who: OWNER }],
      ['access log', {}],
    ] as const;

    for (const [command, options] of tries) {
      for (const user of [ALICE, BOB, STRANGER]) {
        const { content, embeds, deferred } = await world.as(user).run(command, { ...options });
        expect(content, command).toBe(user === STRANGER ? undefined : 'Only the owner of this bot may do that.');
        expect(embeds).toEqual([]);
        expect(deferred).toBe(false);
      }
    }

    expect(world.services.access.list(OWNER.id)).toEqual(before);
  });

  describe.each(['remove', 'block'])('to %s somebody', (command) => {
    test.each(FAILURES)('counts and closes the private channels to them also when %s', async (_, fail) => {
      const { ManageChannels, ManageRoles, SendMessages } = PermissionFlagsBits;
      await start({ allowed: [[ALICE, 'member']], botPermissions: ManageChannels | ManageRoles | SendMessages });
      const { channelId } = await world.services.lucy.init(OWNER.id, world.guild.id);
      const isLetIn = (): boolean =>
        world.server.channel(channelId).permission_overwrites.some(({ id }) => id === ALICE.id);
      expect(isLetIn()).toBe(true);
      const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
      fail(world);

      await owner.run(`access ${command}`, { who: ALICE });

      expect(world.services.access.standing({ id: ALICE.id, roleIds: [] })).toBeUndefined();
      expect(isLetIn()).toBe(false);
      expect(told()).toEqual(['That counts now, but I could not show it. Look with /access edit.']);
      expect(logged).toHaveBeenCalledTimes(1);
    });
  });

  test('to remove somebody is not said to have failed when nothing at all can be said', async () => {
    await start({ allowed: [[ALICE, 'member']] });
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
    world.bot.rest.fail(Routes.editOriginalResponse, DOWN, { times: 1 });
    world.bot.rest.fail(Routes.followup, DOWN, { times: 1 });

    await owner.run('access remove', { who: ALICE });

    expect(world.services.access.levelOf(ALICE.id)).toBeUndefined();
    expect(told()).toEqual([]);
    expect(logged).toHaveBeenCalledTimes(2);
  });
});
