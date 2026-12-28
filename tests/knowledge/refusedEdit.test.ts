import { Routes } from '@slipher/testing';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { TEXT_FIELD, TITLE_FIELD } from '../../src/discord/noteForm';
import { ALICE, BOB, OWNER, setup, type ShownMessage, type TestWorld } from '../fakeDiscord';

const MINUTE = 60_000;
const UNAVAILABLE = { status: 503, code: 0, message: 'Service Unavailable' };

let world: TestWorld;
let time: number;

beforeEach(async () => {
  time = Date.UTC(2026, 0, 2);
  world = await setup({
    now: () => time,
    allowed: [
      [ALICE, 'member'],
      [BOB, 'admin'],
    ],
  });
  await store('Behind the house.');
});
afterEach(async () => {
  await world.close();
});

/** Has the owner write the note without going through Discord. */
const store = async (text: string): Promise<void> => {
  const { knowledge } = world.services;
  const owner = { id: OWNER.id, roleIds: [] };
  const outcome = await knowledge.save(owner, world.guild.id, { title: 'Parking', text });
  if (outcome.kind === 'asked') await knowledge.save(owner, world.guild.id, outcome.again);
};
/** Has Bob send a note whose title is taken, up to the question. */
const add = async (): Promise<void> => {
  await world.as(BOB).run('know add');
  await world.as(BOB).send('note:new', { [TITLE_FIELD]: 'Parking', [TEXT_FIELD]: 'In front.' });
};
const text = async (): Promise<string | undefined> =>
  (await world.services.knowledge.find(world.guild.id, 'Parking'))?.text;
const last = (): ShownMessage | undefined => world.as(BOB).sees().at(-1);
const labels = (): string[] => (last()?.buttons ?? []).map(({ label }) => label);
/** Has Bob press a button while Discord refuses to change the message. */
const pressInVain = async (label: string): Promise<void> => {
  const accept = world.bot.rest.fail(Routes.editOriginalResponse, UNAVAILABLE);
  await expect(world.as(BOB).press(label)).rejects.toThrow('Service Unavailable');
  accept();
};

test('the question after a form comes as a message of its own when Discord refuses to show it', async () => {
  world.bot.rest.fail(Routes.editOriginalResponse, UNAVAILABLE, { times: 1 });

  await add();

  expect(labels()).toEqual(['Replace', 'Cancel']);
  await world.as(BOB).press('Replace');
  expect(await text()).toBe('In front.');
});

describe('a button whose message Discord did not change', () => {
  test('shows at the next press what came of the first, and saves nothing twice', async () => {
    await add();
    await pressInVain('Replace');
    expect(await text()).toBe('In front.');
    expect(labels()).toEqual(['Replace', 'Cancel']);
    // A second save would write over this.
    await store('On the roof.');

    await world.as(BOB).press('Replace');

    expect(last()?.content).toContain('Saved **Parking**');
    expect(labels()).toEqual([]);
    expect(await text()).toBe('On the roof.');
  });

  test('says what was done also when the other button is pressed then', async () => {
    await add();
    await pressInVain('Replace');

    await world.as(BOB).press('Cancel');

    expect(last()?.content).toContain('Saved **Parking**');
    expect(await text()).toBe('In front.');
  });

  test('shows the second question with its buttons, so that the text can still be saved', async () => {
    await add();
    await store('On the roof.');
    await pressInVain('Replace');
    expect(last()?.content).toContain('>>> Behind the house.');

    await world.as(BOB).press('Replace');
    expect(last()?.content).toContain('>>> On the roof.');
    expect(labels()).toEqual(['Replace', 'Cancel']);
    expect(await text()).toBe('On the roof.');

    await world.as(BOB).press('Replace');
    expect(last()?.content).toContain('Saved **Parking**');
    expect(await text()).toBe('In front.');
  });

  test('answers again after a no, and after a note was removed', async () => {
    for (const [label, said] of [
      ['Cancel', 'All right, I changed nothing.'],
      ['Remove', 'Removed **Parking**. I no longer answer from it.'],
    ] as const) {
      await world.as(BOB).run('know remove', { title: 'Parking' });
      await pressInVain(label);
      expect(labels()).toEqual(['Remove', 'Cancel']);

      await world.as(BOB).press(label);

      expect(last()?.content).toBe(said);
      expect(labels()).toEqual([]);
    }
    expect(await text()).toBeUndefined();
  });

  test('knows what came of it for 15 minutes from then on, and never says that nothing was changed', async () => {
    await add();
    time += 15 * MINUTE - 1;
    await pressInVain('Replace');
    time += 15 * MINUTE - 1;
    await pressInVain('Replace');
    time += 1;

    await world.as(BOB).press('Replace');

    expect(last()?.content).toContain('too long ago');
    expect(last()?.content).not.toContain('Nothing was changed');
    expect(await text()).toBe('In front.');
  });

  test('shows it to nobody who may no longer use the bot, or change notes', async () => {
    const { access } = world.services;
    await add();
    await pressInVain('Replace');

    await access.save(OWNER.id, { kind: 'user', id: BOB.id }, { level: 'member' });
    expect((await world.as(BOB).press('Replace')).content).toContain('"Knowledge"');
    await access.remove(OWNER.id, { kind: 'user', id: BOB.id });
    const pressed = await world.as(BOB).press('Replace');

    expect(pressed.messages).toEqual([]);
    expect(JSON.stringify(world.as(BOB).sees())).not.toContain('Saved');
  });
});
