import type { ApiUser, DispatchResult } from '@slipher/testing';
import { ActionRow, Button, ButtonStyle } from 'seyfert';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { TEXT_FIELD, TITLE_FIELD } from '../../src/discord/noteForm';
import { ALICE, BOB, OWNER, setup, type ShownMessage, STRANGER, type TestWorld } from '../fakeDiscord';

const MENU = 'Save as note';
const FORM = 'note:message';
const MINUTE = 60_000;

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
});
afterEach(async () => {
  await world.close();
});

const fields = (title: string, text: string): Record<string, string> => ({ [TITLE_FIELD]: title, [TEXT_FIELD]: text });
const titles = async (): Promise<string[]> =>
  (await world.services.knowledge.list(world.guild.id)).map(({ title }) => title);
/** What stands in the fields of an opened form. */
const values = ({ reply }: DispatchResult): string[] =>
  [...JSON.stringify(reply?.body).matchAll(/"value":("(?:[^"\\]|\\.)*")/g)].map(([, value]) => String(JSON.parse(value ?? '')));

describe('Save as note', () => {
  test('opens the form with the text of the message and its first words, and saves without a question', async () => {
    const id = await world.post('**Parking** is behind the house, and the barrier opens with code 4711\nAsk Dave.');
    const opened = await world.as(BOB).use(MENU, id);

    expect(opened.modal?.customId).toBe(FORM);
    expect(values(opened)).toEqual([
      'Parking is behind the house, and the barrier opens',
      '**Parking** is behind the house, and the barrier opens with code 4711\nAsk Dave.',
    ]);
    const saved = await world.as(BOB).send(FORM, fields('Parking', 'Behind the house.'));
    expect(saved.content).toContain('Saved **Parking**');
    expect(saved.ephemeral).toBe(true);
    expect(await titles()).toEqual(['Parking']);
  });

  test('cuts a message that is longer than a note, and says so', async () => {
    const opened = await world.as(BOB).use(MENU, await world.post(`${'x'.repeat(1499)}😀${'y'.repeat(100)}`));

    expect(values(opened)).toEqual(['x'.repeat(50), 'x'.repeat(1499)]);
    expect(JSON.stringify(opened.reply?.body)).toContain('longer than a note can be');
  });

  test('proposes a title without the marks of Discord, and the text as it was written', async () => {
    for (const [text, title] of [
      ['<@800000000000000001> the wifi password is on the fridge', 'the wifi password is on the fridge'],
      ['<@!800000000000000001>, the wifi password is on the fridge', 'the wifi password is on the fridge'],
      ['<@&800000000000000002> bring your *own* cups', 'bring your own cups'],
      ['<#812345678901234567> is for tournaments', 'is for tournaments'],
      ['<:wave:812345678901234567> welcome, read the rules', 'welcome, read the rules'],
      ['welcome <a:wave_2:812345678901234567> read the rules', 'welcome read the rules'],
      ['<t:1767355200> the doors open', 'the doors open'],
      ['the doors open <t:1767355200:R>', 'the doors open'],
      ['</know add:812345678901234567> saves a note', 'saves a note'],
      ['<id:browse> has all channels', 'has all channels'],
      ['<@800000000000000001> <:wave:812345678901234567>\nThe barrier opens with 4711', 'The barrier opens with 4711'],
      ['read <https://example.org/rules> first', 'read https://example.org/rules first'],
      ['1 < 2 and 3 > 2', '1 < 2 and 3 2'],
    ] as const) {
      const opened = await world.as(BOB).use(MENU, await world.post(text));

      expect(values(opened), text).toEqual([title, text]);
    }
  });

  test('proposes no title for a message that is only a mention', async () => {
    const opened = await world.as(BOB).use(MENU, await world.post('<@800000000000000001>'));

    expect(opened.modal?.customId).toBe(FORM);
    expect(values(opened)).toEqual(['<@800000000000000001>']);
  });

  test('has nothing to save in a message without text', async () => {
    const file = world.file({ name: 'plan.pdf', data: '%PDF' });
    const result = await world.as(BOB).use(MENU, await world.post('', { attachments: [file] }));

    expect(result.modal).toBeUndefined();
    expect(result.content).toContain('no text');
    expect(result.ephemeral).toBe(true);
  });

  test('is for people with the permission: a member is told so, a stranger gets no answer', async () => {
    const id = await world.post('Parking is behind the house.');

    const member = await world.as(ALICE).use(MENU, id);
    expect(member.content).toContain('"Knowledge"');
    expect(member.modal).toBeUndefined();
    const stranger = await world.as(STRANGER).use(MENU, id);
    expect(stranger.messages).toEqual([]);
    expect(stranger.modal).toBeUndefined();
  });

  test('shows nobody the text of a message they cannot read', async () => {
    const id = await world.post('The code is 4711.', { author: BOB, channelId: world.staff.id });
    await world.services.access.save(OWNER.id, { kind: 'user', id: ALICE.id }, { level: 'admin' });

    const result = await world.as(ALICE, { channelId: world.staff.id }).use(MENU, id, { forged: true });

    expect(result.modal).toBeUndefined();
    expect(JSON.stringify(result.reply?.body)).not.toContain('4711');
    expect(result.content).toContain('/know add');
  });
});

describe('a message from a channel that not everyone can read', () => {
  const staff = (user: ApiUser): ReturnType<TestWorld['as']> => world.as(user, { channelId: world.staff.id });
  const last = (): ShownMessage | undefined => staff(BOB).sees().at(-1);
  /** Has Bob save a message of the staff channel, up to the question. */
  const ask = async (title: string = 'Door code', text: string = 'It is 4711.'): Promise<void> => {
    const id = await world.post(text, { author: BOB, channelId: world.staff.id });
    await staff(BOB).use(MENU, id);
    await staff(BOB).send(FORM, fields(title, text));
  };

  test('is saved only after a question that says who will learn it', async () => {
    await ask();
    expect(last()?.content).toContain('everyone who may use me can learn what it says');
    expect(await titles()).toEqual([]);

    await staff(BOB).press('Save anyway');

    expect(last()?.content).toContain('Saved **Door code**');
    expect(await titles()).toEqual(['Door code']);
  });

  test('is not saved when the answer is no', async () => {
    await ask();
    await staff(BOB).press('Cancel');

    expect(last()?.content).toBe('All right, I changed nothing.');
    expect(await titles()).toEqual([]);
  });

  test('is not saved when the answer comes too late', async () => {
    await ask();
    time += 15 * MINUTE;
    await staff(BOB).press('Save anyway');

    expect(last()?.content).toContain('too long ago');
    expect(last()?.content).toContain('Save as note');
    expect(await titles()).toEqual([]);
  });

  test('is not saved by the yes of somebody else', async () => {
    await ask();
    const yes = new Button().setCustomId(last()?.buttons[0]?.customId ?? '').setLabel('Copy').setStyle(ButtonStyle.Success);
    const components = [new ActionRow<Button>().addComponents(yes)];
    await world.client.messages.write(world.staff.id, { content: 'Press', components });

    world.server.setRoles(OWNER, [world.staffRole.id]);
    const pressed = await staff(OWNER).press('Copy');

    expect(pressed.followups[0]?.content).toContain('somebody else');
    expect(await titles()).toEqual([]);
  });

  test('is asked about a second time when its title is taken', async () => {
    await world.services.knowledge.save({ id: OWNER.id, roleIds: [] }, world.guild.id, { title: 'Door code', text: 'Old.' });
    await ask();
    await staff(BOB).press('Save anyway');
    expect(last()?.content).toContain('>>> Old.');

    await staff(BOB).press('Replace');
    expect((await world.services.knowledge.find(world.guild.id, 'door code'))?.text).toBe('It is 4711.');
  });

  test('is a message of a private thread as well', async () => {
    const thread = world.as(BOB, { channelId: world.privateThread.id });
    const id = await world.post('We give her a bike.', { author: BOB, channelId: world.privateThread.id });
    await thread.use(MENU, id);
    await thread.send(FORM, fields('Present', 'A bike.'));

    expect(thread.sees().at(-1)?.buttons.map(({ label }) => label)).toEqual(['Save anyway', 'Cancel']);
    expect(await titles()).toEqual([]);
  });
});
