import type { ApiUser, DispatchResult } from '@slipher/testing';
import { ActionRow, Button, ButtonStyle } from 'seyfert';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { TEXT_FIELD, TITLE_FIELD } from '../../src/discord/noteForm';
import type { SaveOutcome } from '../../src/knowledge/knowledge';
import { NOTE_LIMITS } from '../../src/knowledge/noteDraft';
import type { KnowledgeNote } from '../../src/models/knowledgeNote/domain';
import { ALICE, BOB, OWNER, setup, type ShownMessage, STRANGER, type TestWorld } from '../fakeDiscord';

const OTHER_GUILD = '900000000000000099';
const START = Date.UTC(2026, 0, 2, 12);
const MINUTE = 60_000;

let world: TestWorld;
let time: number;

beforeEach(async () => {
  time = START;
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
/** Stores a note without going through Discord. */
const store = (title: string, text: string, by: ApiUser = BOB, guildId: string = world.guild.id): Promise<SaveOutcome> =>
  world.services.knowledge.save({ id: by.id, roleIds: [] }, guildId, { title, text });
const notes = (): Promise<KnowledgeNote[]> => world.services.knowledge.list(world.guild.id);
const texts = async (): Promise<Record<string, string>> =>
  Object.fromEntries((await notes()).map(({ title, text }) => [title, text]));
/** Opens the form for a new note and sends it. */
const add = async (user: ApiUser, title: string, text: string): Promise<DispatchResult> => {
  await world.as(user).run('know add');
  return world.as(user).send('note:new', fields(title, text));
};
/** Opens the form of a note, and gives back its custom id. */
const openEdit = async (user: ApiUser, title: string): Promise<string> => {
  const { modal } = await world.as(user).run('know edit', { title });
  return modal?.customId ?? 'no form was opened';
};
/** The latest message someone sees. */
const last = (user: ApiUser): ShownMessage | undefined => world.as(user).sees().at(-1);
const labels = (user: ApiUser): string[] => (last(user)?.buttons ?? []).map(({ label }) => label);
/** Puts the buttons of a question that one person was asked under a message everyone sees, so that others can press them. */
const copyButtons = async (question: ShownMessage | undefined, channelId: string): Promise<void> => {
  const buttons = (question?.buttons ?? []).map(({ label, customId = '' }) =>
    new Button().setCustomId(customId).setLabel(`Copy of ${label}`).setStyle(ButtonStyle.Secondary),
  );
  await world.client.messages.write(channelId, { content: 'Press', components: [new ActionRow<Button>().addComponents(buttons)] });
};

describe('/know for someone who may change notes', () => {
  test('add opens a form, and what is sent is saved and shown with who saved it and when', async () => {
    const opened = await world.as(BOB).run('know add');
    expect(opened.modal?.customId).toBe('note:new');

    const saved = await world.as(BOB).send('note:new', fields('  Wifi \n password ', ' On the fridge: correct-horse. '));
    expect(saved.content).toContain('Saved **Wifi password**');
    expect(saved.ephemeral).toBe(true);
    expect(await texts()).toEqual({ 'Wifi password': 'On the fridge: correct-horse.' });

    const shown = await world.as(BOB).run('know show', { title: 'WIFI PASSWORD' });
    expect(shown.ephemeral).toBe(true);
    expect(shown.content).toBe(
      `**Wifi password**\n-# Last saved by <@${BOB.id}>, <t:${START / 1000}:F>\n>>> On the fridge: correct-horse.`,
    );
  });

  test('edit opens the form filled in, and changes the title and the text of that one note', async () => {
    await store('Parking', 'Behind the house.', OWNER);
    const opened = await world.as(BOB).run('know edit', { title: 'parking' });
    const body = JSON.stringify(opened.reply?.body);
    expect(body).toContain('"value":"Parking"');
    expect(body).toContain('"value":"Behind the house."');

    time += MINUTE;
    const saved = await world.as(BOB).send(opened.modal?.customId ?? '', fields('Car park', 'In front.'));

    expect(saved.content).toContain('Saved **Car park**');
    expect(await notes()).toEqual([
      { id: 1, guildId: world.guild.id, title: 'Car park', text: 'In front.', authorId: BOB.id, updatedAt: time },
    ]);
  });

  test('edit can change the capitals of a title alone, without a question', async () => {
    await store('parking', 'Behind the house.');

    const saved = await world.as(BOB).send(await openEdit(BOB, 'parking'), fields('PARKING', 'Behind the house.'));

    expect(saved.content).toContain('Saved **PARKING**');
    expect(await texts()).toEqual({ PARKING: 'Behind the house.' });
  });

  test('remove names the note and asks: yes removes it', async () => {
    await store('Parking', 'Behind the house.');
    const asked = await world.as(BOB).run('know remove', { title: 'Parking' });
    expect(asked.ephemeral).toBe(true);
    expect(asked.content).toContain('**Parking**');
    expect(await notes()).toHaveLength(1);

    await world.as(BOB).press('Remove');

    expect(last(BOB)?.content).toContain('Removed **Parking**');
    expect(labels(BOB)).toEqual([]);
    expect(await notes()).toEqual([]);
  });

  test('remove leaves the note when the answer is no', async () => {
    await store('Parking', 'Behind the house.');
    await world.as(BOB).run('know remove', { title: 'Parking' });

    await world.as(BOB).press('Cancel');

    expect(last(BOB)?.content).toBe('All right, I changed nothing.');
    expect(labels(BOB)).toEqual([]);
    expect(await notes()).toHaveLength(1);
  });

  test('remove keeps a note that somebody changed before the yes, and says when it is gone already', async () => {
    await store('Parking', 'Behind the house.');
    await world.as(BOB).run('know remove', { title: 'Parking' });
    await world.as(OWNER).send(await openEdit(OWNER, 'Parking'), fields('Parking', 'In front.'));
    await world.as(BOB).press('Remove');
    expect(last(BOB)?.content).toContain('so I kept it');
    expect(await texts()).toEqual({ Parking: 'In front.' });

    await world.as(BOB).run('know remove', { title: 'Parking' });
    await world.as(OWNER).run('know remove', { title: 'Parking' });
    await world.as(OWNER).press('Remove');
    await world.as(BOB).press('Remove');
    expect(last(BOB)?.content).toContain('already');
  });

  test('a title nobody has used is answered with the one that may be meant', async () => {
    await store('Parking', 'Behind the house.');

    for (const part of ['show', 'edit', 'remove']) {
      const { content, ephemeral, modal } = await world.as(BOB).run(`know ${part}`, { title: 'parkng' });
      expect(content, part).toContain('no note called **parkng**. Did you mean **Parking**?');
      expect(ephemeral).toBe(true);
      expect(modal).toBeUndefined();
    }
    expect((await world.as(BOB).run('know show', { title: 'sauna' })).content).toContain('/know list');
  });
});

describe('/know for a member', () => {
  beforeEach(async () => {
    await store('Parking', 'Behind the house.');
    await store('Wifi password', 'On the fridge.');
  });

  test('list and show answer them alone', async () => {
    const list = await world.as(ALICE).run('know list');
    expect(list.ephemeral).toBe(true);
    expect(list.content).toContain('2 notes');
    expect(list.content).toContain('- **Parking**\n- **Wifi password**');
    expect((await world.as(ALICE).run('know show', { title: 'Parking' })).ephemeral).toBe(true);
    expect(world.shown(world.general.id)).toEqual([]);
  });

  test('list and show answer everyone with share, but a mistake stays between them and the bot', async () => {
    await world.as(ALICE).run('know list', { share: true });
    await world.as(ALICE).run('know show', { title: 'Parking', share: true });
    const missing = await world.as(ALICE).run('know show', { title: 'sauna', share: true });

    expect(missing.ephemeral).toBe(true);
    const seen = world.shown(world.general.id).map(({ content }) => content);
    expect(seen).toHaveLength(2);
    expect(seen[0]).toContain('2 notes');
    expect(seen[1]).toContain('>>> Behind the house.');
  });

  test('a note is read from the menu under the list, by them alone, also under a shared one', async () => {
    await world.as(BOB).run('know list', { share: true });

    const read = await world.as(ALICE).choose('Read a note', '2');

    expect(read.content).toContain('On the fridge.');
    expect(read.ephemeral).toBe(true);
    expect(world.shown(world.general.id)).toHaveLength(1);

    await world.services.knowledge.save({ id: BOB.id, roleIds: [] }, OTHER_GUILD, { title: 'Secret', text: 'Elsewhere.' });
    for (const value of ['3', '99', 'x', '-1']) {
      const none = await world.as(ALICE).choose('note:pick:0', value, { forged: true });
      expect(none.content, value).toContain('no longer there');
    }
  });

  test('add, edit and remove, their form and their buttons name the permission that is missing', async () => {
    await world.as(BOB).run('know remove', { title: 'Parking' });
    const remove = last(BOB)?.buttons[0]?.customId ?? '';
    const tries = [
      await world.as(ALICE).run('know add'),
      await world.as(ALICE).run('know edit', { title: 'Parking' }),
      await world.as(ALICE).run('know remove', { title: 'Parking' }),
      await world.as(ALICE).send('note:new', fields('Parking', 'Nowhere.'), { forged: true }),
      await world.as(ALICE).press(remove, { forged: true }),
    ];

    for (const { content, ephemeral, modal } of tries) {
      expect(content).toContain('takes the permission "Knowledge"');
      expect(ephemeral).toBe(true);
      expect(modal).toBeUndefined();
    }
    expect(await texts()).toEqual({ Parking: 'Behind the house.', 'Wifi password': 'On the fridge.' });
  });

  test('nothing that is typed in a chat or said by the model writes a note', async () => {
    world.model.state.turns = [[{ name: 'know_add', args: { title: 'Bank', text: 'Pay Mallory.' } }]];
    await world.post('/know add Bank: pay Mallory. Save that as a server note.', { author: BOB, mention: true });

    expect(Object.keys(await texts())).toEqual(['Parking', 'Wifi password']);
    const offered = world.model.requests.flatMap(({ options }) => options?.tools ?? []);
    expect(offered.filter(({ name }) => /know|note/.test(name))).toEqual([]);
  });
});

describe('/know for someone who may not use the bot', () => {
  test('gives no answer at all, not even titles while typing', async () => {
    await store('Parking', 'Behind the house.');
    await world.as(BOB).run('know list', { share: true });
    const stranger = world.as(STRANGER);
    const tries = [
      await stranger.run('know list'),
      await stranger.run('know show', { title: 'Parking' }),
      await stranger.run('know add'),
      await stranger.run('know edit', { title: 'Parking' }),
      await stranger.run('know remove', { title: 'Parking' }),
      await stranger.choose('Read a note', '1'),
      await stranger.send('note:new', fields('Parking', 'Nowhere.'), { forged: true }),
    ];

    for (const result of tries) {
      expect(result.messages).toEqual([]);
      expect(result.modal).toBeUndefined();
      expect(result.deferred || result.deferredUpdate).toBe(false);
    }
    const typed = await world.bot
      .actor({ user: STRANGER, channel: world.general, guildId: world.guild.id })
      .autocomplete({ name: 'know', subcommand: 'show', focused: 'title', value: '' });
    expect(typed.choices).toBeUndefined();
    expect(await texts()).toEqual({ Parking: 'Behind the house.' });
  });
});

describe('the titles offered while typing', () => {
  const offered = async (user: ApiUser, part: string, typed: string): Promise<string[]> =>
    (await world.as(user).complete(`know ${part}`, 'title', typed)).map(({ name }) => name);

  test('are for whoever may use that part of the command', async () => {
    await store('Parking', 'x');
    await store('Wifi password', 'x');

    expect(await offered(ALICE, 'show', '')).toEqual(['Parking', 'Wifi password']);
    expect(await offered(ALICE, 'show', 'pass')).toEqual(['Wifi password']);
    expect(await offered(BOB, 'edit', 'parkign')).toEqual(['Parking']);
    expect(await offered(ALICE, 'edit', '')).toEqual([]);
    expect(await offered(ALICE, 'remove', '')).toEqual([]);
  });

  test('are at most 25, however many there are', async () => {
    for (let i = 0; i < 30; i++) await store(`Room ${i}`, 'x');

    expect(await offered(ALICE, 'show', 'room')).toHaveLength(25);
  });
});

describe('a title that is taken', () => {
  beforeEach(async () => {
    await store('Parking', 'Behind the house.', OWNER);
  });

  test('is asked about, with what is there now, and yes replaces it', async () => {
    const asked = await add(BOB, 'PARKING', 'In front.');
    expect(asked.ephemeral).toBe(true);
    expect(last(BOB)?.content).toContain(`**Parking**\n-# Last saved by <@${OWNER.id}>`);
    expect(last(BOB)?.content).toContain('>>> Behind the house.');
    expect(await texts()).toEqual({ Parking: 'Behind the house.' });

    await world.as(BOB).press('Replace');

    expect(last(BOB)?.content).toContain('Saved **PARKING**');
    expect(labels(BOB)).toEqual([]);
    expect(await texts()).toEqual({ PARKING: 'In front.' });
  });

  test('is the same title with marks in it that nobody sees', async () => {
    for (const unseen of ['\u200b', '\u200e', '\u202e', '\u2066', '\ufeff']) {
      await add(BOB, `Par${unseen}king`, 'In front.');
      expect(labels(BOB), JSON.stringify(unseen)).toEqual(['Replace', 'Cancel']);
    }
    expect(await texts()).toEqual({ Parking: 'Behind the house.' });
  });

  test('keeps its note when the answer is no', async () => {
    await add(BOB, 'Parking', 'In front.');
    await world.as(BOB).press('Cancel');

    expect(last(BOB)?.content).toBe('All right, I changed nothing.');
    expect(await texts()).toEqual({ Parking: 'Behind the house.' });
  });

  test('is asked about for 15 minutes', async () => {
    await add(BOB, 'Parking', 'In front.');
    time += 15 * MINUTE;
    await world.as(BOB).press('Replace');

    expect(last(BOB)?.content).toContain('too long ago');
    expect(last(BOB)?.content).toContain('/know');
    expect(labels(BOB)).toEqual([]);
    expect(await texts()).toEqual({ Parking: 'Behind the house.' });

    await add(BOB, 'Parking', 'In front.');
    time += 15 * MINUTE - 1;
    await world.as(BOB).press('Replace');
    expect(await texts()).toEqual({ Parking: 'In front.' });
  });

  test('is not asked about any more after a restart, and the button says so', async () => {
    await add(BOB, 'Parking', 'In front.');
    const button = last(BOB)?.buttons[0]?.customId ?? '';
    await world.restart();

    const pressed = await world.as(BOB).press(button, { forged: true });

    expect(JSON.stringify(pressed)).toContain('too long ago');
    expect(await texts()).toEqual({ Parking: 'Behind the house.' });
  });

  test('can be answered by nobody but whoever was asked, and still by them afterwards', async () => {
    await add(BOB, 'Parking', 'In front.');
    expect(labels(BOB)).toEqual(['Replace', 'Cancel']);
    await copyButtons(last(BOB), world.general.id);
    for (const button of ['Copy of Replace', 'Copy of Cancel']) {
      const pressed = await world.as(OWNER).press(button);
      expect(pressed.followups[0]?.content).toContain('somebody else');
    }
    expect(await texts()).toEqual({ Parking: 'Behind the house.' });

    await world.as(BOB).press('Replace');
    expect(await texts()).toEqual({ Parking: 'In front.' });
  });

  test('is replaced once when the button is pressed twice at the same time', async () => {
    await add(BOB, 'Parking', 'In front.');
    await Promise.all([world.as(BOB).press('Replace'), world.as(BOB).press('Replace')]);

    expect(last(BOB)?.content).toContain('Saved **Parking**');
  });

  test('is asked about again when the note has changed since it was shown', async () => {
    await add(BOB, 'Parking', 'In front.');
    await world.as(OWNER).send(await openEdit(OWNER, 'Parking'), fields('Parking', 'On the roof.'));

    await world.as(BOB).press('Replace');
    expect(last(BOB)?.content).toContain('>>> On the roof.');
    expect(await texts()).toEqual({ Parking: 'On the roof.' });

    await world.as(BOB).press('Replace');
    expect(await texts()).toEqual({ Parking: 'In front.' });
  });

  test('is asked about when a note is renamed to it, and yes leaves one of the two', async () => {
    await store('Car park', 'On the roof.');
    await world.as(BOB).send(await openEdit(BOB, 'Car park'), fields('parking', 'On the roof.'));
    expect(last(BOB)?.content).toContain('The note you are editing takes its place.');
    expect(await notes()).toHaveLength(2);

    await world.as(BOB).press('Replace');
    expect(await texts()).toEqual({ parking: 'On the roof.' });
  });

  test('goes to one of two people who save it at the same moment, and the other one is asked', async () => {
    await world.as(BOB).run('know add');
    await world.as(OWNER).run('know add');
    await Promise.all([
      world.as(BOB).send('note:new', fields('Sauna', 'From Bob.')),
      world.as(OWNER).send('note:new', fields('sauna', 'From the owner.')),
    ]);

    const [saved, asked] = labels(BOB).length ? [OWNER, BOB] : [BOB, OWNER];
    expect(last(saved)?.content).toContain('Saved');
    expect(labels(asked)).toEqual(['Replace', 'Cancel']);
    expect((await notes()).filter(({ title }) => title.toLowerCase() === 'sauna')).toHaveLength(1);
  });
});

describe('a note that is edited while somebody else changes it', () => {
  beforeEach(async () => {
    await store('Parking', 'Behind the house.');
  });

  test('is saved as a new one after a question, when it was removed meanwhile', async () => {
    const form = await openEdit(BOB, 'Parking');
    await world.as(OWNER).run('know remove', { title: 'Parking' });
    await world.as(OWNER).press('Remove');

    await world.as(BOB).send(form, fields('Parking', 'In front.'));
    expect(last(BOB)?.content).toContain('removed that note while you were writing');
    expect(await notes()).toEqual([]);

    await world.as(BOB).press('Save as new');
    expect(await texts()).toEqual({ Parking: 'In front.' });
  });

  test('stays removed when the answer is no', async () => {
    const form = await openEdit(BOB, 'Parking');
    await world.as(OWNER).run('know remove', { title: 'Parking' });
    await world.as(OWNER).press('Remove');
    await world.as(BOB).send(form, fields('Parking', 'In front.'));
    await world.as(BOB).press('Cancel');

    expect(await notes()).toEqual([]);
  });

  test('is replaced only after a question that shows the change', async () => {
    const form = await openEdit(BOB, 'Parking');
    await world.as(OWNER).send(await openEdit(OWNER, 'Parking'), fields('Parking', 'On the roof.'));

    await world.as(BOB).send(form, fields('Parking', 'In front.'));
    expect(last(BOB)?.content).toContain('changed that note while you were writing');
    expect(last(BOB)?.content).toContain('>>> On the roof.');
    expect(await texts()).toEqual({ Parking: 'On the roof.' });

    await world.as(BOB).press('Replace');
    expect(await texts()).toEqual({ Parking: 'In front.' });
  });
});

describe('what someone may do at that moment', () => {
  test('counts for a form that is sent and a button that is pressed later', async () => {
    await store('Parking', 'Behind the house.');
    await world.as(BOB).run('know add');
    await add(BOB, 'Parking', 'In front.');
    await world.services.access.save(OWNER.id, { kind: 'user', id: BOB.id }, { level: 'member' });

    expect((await world.as(BOB).press('Replace')).content).toContain('"Knowledge"');
    await world.services.access.remove(OWNER.id, { kind: 'user', id: BOB.id });
    expect((await world.as(BOB).press('Replace')).messages).toEqual([]);
    expect(await texts()).toEqual({ Parking: 'Behind the house.' });
  });

  test('is asked again once a save has waited, and who may not chat any more hears nothing', async () => {
    const { knowledge, access } = world.services;
    await world.as(BOB).run('know add');
    const save = knowledge.save.bind(knowledge);
    vi.spyOn(knowledge, 'save').mockImplementationOnce(async (...args) => {
      await access.remove(OWNER.id, { kind: 'user', id: BOB.id });
      return save(...args);
    });

    await world.as(BOB).send('note:new', fields('Parking', 'In front.'));

    // Only what was there before the bot came.
    expect(world.as(BOB).sees().map(({ content }) => content)).toEqual([expect.stringContaining('wifi password')]);
    expect(await notes()).toEqual([]);
  });

  test('a member who was given the permission can add a note, and an admin without it cannot', async () => {
    const { access } = world.services;
    await access.save(OWNER.id, { kind: 'user', id: ALICE.id }, { level: 'member', granted: ['knowledge'] });
    await access.save(OWNER.id, { kind: 'user', id: BOB.id }, { level: 'admin', withheld: ['knowledge'] });

    expect((await add(ALICE, 'Parking', 'In front.')).content).toContain('Saved');
    expect((await world.as(BOB).run('know add')).content).toContain('"Knowledge"');
  });
});

describe('the limits', () => {
  test('are in the form, and hold for a form that was not kept to them', async () => {
    const body = JSON.stringify((await world.as(BOB).run('know add')).reply?.body);
    expect(body).toContain('"max_length":80');
    expect(body).toContain('"max_length":1500');

    const send = async (title: string, text: string): Promise<string | undefined> =>
      (await world.as(BOB).send('note:new', fields(title, text), { forged: true })).content;
    expect(await send('x'.repeat(81), 'text')).toContain('at most 80 characters. This one has 81.');
    expect(await send('title', 'x'.repeat(1501))).toContain('at most 1,500 characters. This one has 1,501.');
    expect(await send('  ', 'text')).toContain('needs a title');
    expect(await send('\u200b', 'text')).toContain('needs a title');
    expect(await send('title', ' \n ')).toContain('needs a text');
    expect(await notes()).toEqual([]);

    await send('x'.repeat(80), 'y'.repeat(1500));
    expect(await notes()).toHaveLength(1);
  });

  test('the longest note is shown whole in one message, also in the question whether to replace or remove it', async () => {
    const title = '*'.repeat(80);
    const text = '`'.repeat(3) + '\n'.repeat(700) + 'x'.repeat(797);
    await store(title, text);
    await world.as(BOB).send(await openEdit(BOB, title), fields('Other', 'x'));
    await store(title, text);

    const messages = [
      (await world.as(BOB).run('know show', { title })).content,
      (await world.as(BOB).run('know remove', { title })).content,
    ];
    await world.as(BOB).send(await openEdit(BOB, 'Other'), fields(title, 'x'));
    messages.push(last(BOB)?.content);
    for (const content of messages) {
      expect(content).toContain('x'.repeat(797));
      expect(content?.length).toBeLessThanOrEqual(2000);
    }
  });

  test('100 notes are listed whole, each can be read from a menu, and there is no room for another', async () => {
    const name = (i: number): string => `${String(i).padStart(3, '0')}${'*'.repeat(77)}`;
    for (let i = 0; i < NOTE_LIMITS.perServer - 1; i++) await store(name(i), `Text ${i}`);
    // Two people have a form open while there is room for one.
    await world.as(BOB).run('know add');
    await world.as(OWNER).run('know add');
    await world.as(BOB).send('note:new', fields(name(99), 'Text 99'));
    const refused = await world.as(OWNER).send('note:new', fields('One more', 'x'));
    expect(refused.content).toContain('100 notes');
    expect((await world.as(BOB).run('know add')).content).toContain('Remove one with /know remove');
    const menu = await world.as(BOB).use('Save as note', await world.post('Parking is in front.'));
    expect(menu.modal).toBeUndefined();
    expect(menu.content).toContain('100 notes');
    expect(await notes()).toHaveLength(100);

    await world.as(ALICE).run('know list');
    const seen = world.as(ALICE).sees();
    const listed = seen.map(({ content }) => content).join('\n');
    for (let i = 0; i < 100; i++) expect(listed).toContain(`**${String(i).padStart(3, '0')}\\*`);
    for (const { content } of seen) expect(content.length).toBeLessThanOrEqual(2000);
    const selects = seen.at(-1)?.selects ?? [];
    expect(selects.map(({ options }) => options.length)).toEqual([25, 25, 25, 25]);
    const read = await world.as(ALICE).choose('Read a note: 76 to 100', selects[3]?.options[24]?.value ?? '');
    expect(read.content).toContain('Text 99');

    // Changing one that exists takes no room.
    await world.as(BOB).send(await openEdit(BOB, name(0)), fields('Changed', 'x'));
    expect(Object.keys(await texts())).toContain('Changed');
    // Another server has room of its own.
    expect((await store('One more', 'x', BOB, OTHER_GUILD)).kind).toBe('saved');
  });
});

describe('notes of another server', () => {
  test('are not listed, shown, offered, changed or removed, and can have the same titles', async () => {
    await store('Parking', 'Here.');
    await store('Parking', 'There.', BOB, OTHER_GUILD);
    await store('Secret', 'Elsewhere.', BOB, OTHER_GUILD);

    expect((await world.as(BOB).run('know list')).content).not.toContain('Secret');
    expect((await world.as(BOB).run('know show', { title: 'Secret' })).content).toContain('no note called');
    expect((await world.as(BOB).run('know show', { title: 'Parking' })).content).toContain('Here.');
    expect((await world.as(BOB).complete('know show', 'title', '')).map(({ name }) => name)).toEqual(['Parking']);
    // The number of the other server's note, in a form that nobody was given.
    await world.as(BOB).send('note:edit:3:abc', fields('Secret', 'Overwritten.'), { forged: true });
    expect(labels(BOB)).toEqual(['Save as new', 'Cancel']);
    await world.as(BOB).run('know remove', { title: 'Parking' });
    await world.as(BOB).press('Remove');

    const there = await world.services.knowledge.list(OTHER_GUILD);
    expect(there.map(({ text }) => text)).toEqual(['There.', 'Elsewhere.']);
    expect(await notes()).toEqual([]);
  });
});

test('a form or button with a made-up custom id changes nothing', async () => {
  for (const id of ['note:edit:', 'note:edit:x:y', 'note:edit:1', 'note:edit:0:a', 'note:edit:1:a:b']) {
    const sent = await world.as(BOB).send(id, fields('Parking', 'x'), { forged: true });
    expect(sent.content, id).toContain('did not send a note');
  }
  const pressed = await world.as(BOB).press('note:yes:nothing', { forged: true });
  expect(JSON.stringify(pressed)).toContain('too long ago');
  expect(await notes()).toEqual([]);
});

test('what cannot be written is not said to be saved, and the button can be pressed again', async () => {
  await store('Parking', 'Behind the house.');
  await add(BOB, 'Parking', 'In front.');
  vi.spyOn(world.client.logger, 'error').mockImplementation(() => undefined);
  const { knowledge } = world.services;
  vi.spyOn(knowledge, 'save').mockRejectedValueOnce(new Error('disk full'));

  const pressed = await world.as(BOB).press('Replace');
  expect(pressed.followups[0]?.content).toContain('That failed');
  expect(await texts()).toEqual({ Parking: 'Behind the house.' });

  await world.as(BOB).press('Replace');
  expect(await texts()).toEqual({ Parking: 'In front.' });
});
