import { type DispatchResult, Routes } from '@slipher/testing';
import { MessageFlags } from 'seyfert';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { NOTE_FIELD, WHEN_FIELD } from '../../src/reminders/form';
import { ALICE, BOB, OWNER, type Person } from '../fakeDiscord';
import {
  HOUR,
  type Lost,
  openTexts,
  remind,
  type ReminderWorld,
  reminderWorld,
  takeFromAlice,
} from './reminderWorld';

const MISSING = 'That takes the permission "Reminders". Only the owner of this bot can give it to you.';
/** What Alice is told once she has lost something: nothing at all when she may not use the bot any more. */
const TOLD: readonly (readonly [Lost, string[]])[] = [
  ['reminders', [MISSING]],
  ['chat', []],
];

describe('who loses a permission while the bot is at work', () => {
  let world: ReminderWorld;
  let alice: Person;
  beforeEach(async () => {
    world = await reminderWorld();
    alice = world.as(ALICE);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await world.close();
  });

  /** Does something, and something else while Discord has not yet answered the bot's first request of a kind. */
  const during = async (
    route: Parameters<ReminderWorld['bot']['rest']['gateNext']>[0],
    work: () => Promise<DispatchResult>,
    meanwhile: () => Promise<void>,
  ): Promise<DispatchResult> => {
    const { hit, release } = world.bot.rest.gateNext(route);
    const working = work();
    await hit;
    await meanwhile();
    release();
    return working;
  };
  /** What stands in the channel for Alice alone. */
  const toldAlone = (): string[] =>
    alice.sees().flatMap(({ flags, content }) => (flags & MessageFlags.Ephemeral ? [content] : []));

  describe('on a command or a form', () => {
    const messageId = '123';
    const ways: readonly (readonly [string, () => Promise<DispatchResult>])[] = [
      ['/remind me', () => alice.run('remind me', { when: 'in 1 hour', what: 'x' })],
      ['/remind list', () => alice.run('remind list')],
      ['/remind zone', () => alice.run('remind zone', { zone: 'Tokyo' })],
      [
        'the form of "Remind me"',
        () =>
          alice.send(`reminders:about:${messageId}`, { [WHEN_FIELD]: 'in 1 hour', [NOTE_FIELD]: 'x' }, { forged: true }),
      ],
    ];
    test.each(ways.flatMap(([name, way]) => TOLD.map(([lost, told]) => ({ name, way, lost, told }))))(
      'has nothing stored by $name when $lost is gone before the work begins',
      async ({ way, lost, told }) => {
        await during(Routes.interactionCallback, way, () => takeFromAlice(world, lost));

        expect(toldAlone()).toEqual(told);
        expect(await openTexts(world)).toEqual([]);
        expect((await world.services.people.timeZoneOf(ALICE.id)).own).toBe(false);
      },
    );

    test.each(TOLD)('does not see the result when "%s" is gone after the work', async (lost, told) => {
      await remind(world, { text: 'secret plan' });
      const { reminders } = world.services;
      const list = reminders.list.bind(reminders);
      vi.spyOn(reminders, 'list').mockImplementationOnce(async (userId) => {
        const found = await list(userId);
        await takeFromAlice(world, lost);
        return found;
      });

      await alice.run('remind list');

      expect(toldAlone()).toEqual(told);
    });

    test.each(TOLD)('sees no further page of a long list when "%s" is gone after the first', async (lost, told) => {
      for (let i = 0; i < 30; i++) await remind(world, { text: `${i} ${'x'.repeat(490)}` });

      await during(Routes.editOriginalResponse, () => alice.run('remind list'), () => takeFromAlice(world, lost));

      const [first, ...rest] = toldAlone();
      expect(first).toContain('Your reminders, soonest first:');
      expect(rest).toEqual(told);
    });
  });

  describe('on a button under a reminder', () => {
    const text = `⏰ <@${ALICE.id}> water the plants`;
    beforeEach(async () => {
      await remind(world);
      world.clock.now += HOUR;
      await world.services.reminders.sendDue();
    });
    const asItWas = (): void => {
      const [shown] = world.shown(world.general.id);
      expect(shown).toMatchObject({ content: text, edited: false });
      expect(shown?.buttons).toHaveLength(4);
    };

    test.each(TOLD)('puts nothing off when "%s" is gone before the work begins', async (lost, told) => {
      await during(Routes.interactionCallback, () => alice.press('In 1 hour'), () => takeFromAlice(world, lost));

      asItWas();
      expect(toldAlone()).toEqual(told);
      expect(await openTexts(world)).toEqual([]);
    });

    test.each(TOLD)('finds the message as it was when "%s" is gone after the work', async (lost, told) => {
      const { reminders } = world.services;
      const putOff = reminders.putOff.bind(reminders);
      vi.spyOn(reminders, 'putOff').mockImplementationOnce(async (...asked) => {
        const done = await putOff(...asked);
        await takeFromAlice(world, lost);
        return done;
      });

      await alice.press('In 1 hour');

      asItWas();
      expect(toldAlone()).toEqual(told);
    });

    test('is told what is missing also when the work failed, and the log has the failure', async () => {
      const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue();
      const failure = new Error('disk full');
      vi.spyOn(world.services.reminders, 'putOff').mockImplementationOnce(async () => {
        await takeFromAlice(world, 'reminders');
        throw failure;
      });

      await alice.press('In 1 hour');

      asItWas();
      expect(toldAlone()).toEqual([MISSING]);
      expect(logged).toHaveBeenCalledWith(failure);
    });
  });

  test('is told so in a direct message as well, where their roles are looked up', async () => {
    const { access } = world.services;
    const role = { kind: 'role', id: world.staffRole.id, guildId: world.guild.id } as const;
    await access.remove(OWNER.id, { kind: 'user', id: ALICE.id });
    await access.save(OWNER.id, role, { level: 'member' });
    world.server.setRoles(ALICE, [world.staffRole.id]);
    await remind(world, { private: true });
    world.clock.now += HOUR;
    await world.services.reminders.sendDue();
    const inDirect = world.as(ALICE, { channelId: world.server.directChannel(ALICE.id) });

    const pressed = await during(
      Routes.interactionCallback,
      () => inDirect.press('In 1 hour'),
      async () => void (await access.save(OWNER.id, role, { level: 'member', withheld: ['reminders'] })),
    );

    expect(pressed.followups.map(({ content }) => content)).toEqual([MISSING]);
    expect(world.direct(ALICE.id)[0]).toMatchObject({ content: '⏰ water the plants', edited: false });
    expect(await openTexts(world)).toEqual([]);
  });

  describe('on the menu that removes reminders', () => {
    let before: string[];
    let chosen: string;
    beforeEach(async () => {
      chosen = String((await remind(world, { text: 'first' })).id);
      await remind(world, { text: 'second', when: 'in 2 hours' });
      await remind(world, { userId: BOB.id });
      await alice.run('remind list');
      before = toldAlone();
      expect(before).toEqual([expect.stringContaining('first')]);
    });
    const choose = (): Promise<DispatchResult> => alice.choose('Remove reminders', chosen);

    test.each(TOLD)('removes nothing when "%s" is gone before the work begins', async (lost, told) => {
      await during(Routes.interactionCallback, choose, () => takeFromAlice(world, lost));

      expect(toldAlone()).toEqual([...before, ...told]);
      expect(await openTexts(world)).toEqual(['first', 'second']);
    });

    test.each(TOLD)('finds the list as it was when "%s" is gone after the work', async (lost, told) => {
      const { reminders } = world.services;
      const cancel = reminders.cancel.bind(reminders);
      vi.spyOn(reminders, 'cancel').mockImplementationOnce(async (...asked) => {
        const removed = await cancel(...asked);
        await takeFromAlice(world, lost);
        return removed;
      });

      await choose();

      expect(toldAlone()).toEqual([...before, ...told]);
    });
  });
});
