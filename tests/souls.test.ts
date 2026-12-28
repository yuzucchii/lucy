import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import SoulPicker from '../src/components/soulPicker';
import SoulUndo from '../src/components/soulUndo';
import SoulUse from '../src/components/soulUse';
import { SOUL_EXAMPLE_FILE, SOUL_MAX_CHARS, SOULS_FOLDER } from '../src/config';
import { NO_MENTIONS } from '../src/discord/reply';
import { Soul, type SoulOptions } from '../src/soul';
import { loadCharacters, parseCharacter, type UnreadableCharacter } from '../src/souls';
import { ALICE, OWNER, setup, type SetupOptions, type ShownMessage, STRANGER, type TestWorld } from './fakeDiscord';

const FOLDER = resolve(__dirname, '..', SOULS_FOLDER);
const SHIPPED = ['butler', 'coach', 'engineer', 'night-owl', 'plain'];

/** What the file of a character holds, with what is different in it. */
function written(changes: Record<string, string | undefined> = {}, text: string = 'You are a pirate.'): string {
  const fields = { name: 'Pirate', tagline: 'Talks like a captain', asks: 'hey', answers: 'Ahoy.', ...changes };
  const lines = Object.entries(fields).flatMap(([key, value]): string[] =>
    value === undefined ? [] : [`${key}: ${value}`],
  );
  return ['---', ...lines, '---', text, ''].join('\n');
}

/** A new folder with these files. */
function folderWith(files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), 'souls-'));
  for (const [name, source] of Object.entries(files)) writeFileSync(join(folder, name), source);
  return folder;
}

const character = (id: string) => parseCharacter(id, readFileSync(join(FOLDER, `${id}.md`), 'utf8'), SOUL_MAX_CHARS);
const starter = () => readFileSync(resolve(__dirname, '..', SOUL_EXAMPLE_FILE), 'utf8').trim();

describe('choosing a character', () => {
  let world: TestWorld;

  const start = async (options: SetupOptions = {}): Promise<void> => {
    // Some of these folders are broken on purpose. Whether that is told is tested further down.
    vi.spyOn(console, 'warn').mockReturnValue(undefined);
    world = await setup(options);
  };
  afterEach(async () => {
    await world.close();
    vi.restoreAllMocks();
  });

  const owner = () => world.as(OWNER);
  /** The owner's latest message, as it stands now. */
  const card = (): ShownMessage => {
    const last = owner().sees().at(-1);
    if (!last) throw new Error('The owner sees nothing.');
    return last;
  };
  const labels = (): string[] => card().buttons.map(({ label }) => label);
  const pick = (id: string) => owner().choose('Choose a character', id);
  const file = () => (existsSync(world.soulFiles.path) ? readFileSync(world.soulFiles.path, 'utf8') : undefined);
  const prompt = async (): Promise<string> => {
    await world.post('how are you?', { mention: true });
    return world.model.prompts.at(-1) ?? '';
  };

  test('goes from the menu to a look at one, back, to another one, and that one answers', async () => {
    await start();
    const opened = await owner().run('soul presets');
    expect(opened.ephemeral).toBe(true);
    const menu = card();
    expect(menu.content).toContain('In use now: **Starter**');
    expect(menu.selects[0]?.options.map(({ value }) => value)).toEqual(['_starter', ...SHIPPED]);
    expect(JSON.stringify(opened.reply?.body)).toContain(character('coach').tagline);

    await pick('butler');
    const butler = character('butler');
    expect(card()).toMatchObject({ id: menu.id, content: butler.tagline, selects: [] });
    expect(card().embeds).toMatchObject([
      {
        title: 'Butler',
        description: butler.text,
        fields: [{ name: 'How it sounds', value: `> ${butler.sample?.asks}\n${butler.sample?.answers}` }],
      },
    ]);
    expect(labels()).toEqual(['Use this', 'Back']);
    // A look changes nothing.
    expect(file()).toBeUndefined();

    await owner().press('Back');
    expect(card()).toMatchObject({ id: menu.id, content: menu.content, embeds: [], buttons: [] });
    expect(card().selects).toEqual(menu.selects);

    await pick('engineer');
    await owner().press('Use this');
    expect(card()).toMatchObject({
      id: menu.id,
      content: 'Done. **Senior engineer** is in use from the next answer on.',
      embeds: [],
    });
    expect(labels()).toEqual(['Undo']);
    expect(file()).toBe(`${character('engineer').text}\n`);
    const next = await prompt();
    expect(next).toContain(character('engineer').text);
    expect(next).not.toContain(starter());
    // Nobody else was shown any of it.
    expect(world.as(ALICE).sees().some(({ content }) => content.includes('Senior engineer'))).toBe(false);
  });

  test('is undone in one tap, and undone again', async () => {
    await start();
    writeFileSync(world.soulFiles.path, 'You speak in haiku.');
    await owner().run('soul presets');
    expect(card().content).toContain('In use now: a text of your own.');
    await pick('butler');
    await owner().press('Use this');

    await owner().press('Undo');
    expect(card().content).toBe('Undone. Your own text is in use from the next answer on.');
    expect(file()).toBe('You speak in haiku.\n');

    await owner().press('Undo');
    expect(card().content).toBe('Undone. **Butler** is in use from the next answer on.');
    expect(await prompt()).toContain(character('butler').text);
  });

  test('of the starter removes the own file, and undo brings that back', async () => {
    await start();
    writeFileSync(world.soulFiles.path, 'You speak in haiku.');
    await owner().run('soul presets');
    await pick('_starter');
    expect(card().embeds).toMatchObject([{ title: 'Starter', description: starter(), fields: [] }]);
    await owner().press('Use this');
    expect(file()).toBeUndefined();

    await owner().press('Undo');
    expect(file()).toBe('You speak in haiku.\n');
  });

  test('is undone once when the button is pressed twice in a row', async () => {
    await start();
    await owner().run('soul presets');
    await pick('butler');
    await owner().press('Use this');

    await Promise.all([owner().press('Undo'), owner().press('Undo')]);
    expect(file()).toBeUndefined();
    expect(card().content).toBe('Undone. **Starter** is in use from the next answer on.');
  });

  test('is not undone by the button of an older change, which would bring back something else', async () => {
    await start();
    await owner().run('soul presets');
    await pick('butler');
    await owner().press('Use this');
    const old = card();
    await owner().run('soul presets');
    await pick('coach');
    await owner().press('Use this');

    const pressed = await owner().press('Undo', { messageId: old.id });
    expect(pressed.content).toContain('changed since');
    expect(pressed.ephemeral).toBe(true);
    expect(file()).toBe(`${character('coach').text}\n`);
  });

  test('is not undone by the button of an older change that had the same personality before it', async () => {
    await start();
    await owner().run('soul presets');
    await pick('butler');
    await owner().press('Use this');
    const old = card();
    await owner().run('soul reset');
    await owner().run('soul presets');
    await pick('coach');
    await owner().press('Use this');

    // Both followed the starter, but only the later one is the last change.
    const pressed = await owner().press('Undo', { messageId: old.id });
    expect(pressed.content).toContain('changed since');
    expect(pressed.ephemeral).toBe(true);
    expect(file()).toBe(`${character('coach').text}\n`);
  });

  test('stays undone when its button is pressed after /soul undo, and is out of its reach once it is back', async () => {
    await start();
    await owner().run('soul presets');
    await pick('butler');
    await owner().press('Use this');
    const [undo] = card().buttons;
    const press = () => owner().press(undo?.customId ?? '', { forged: true });

    await owner().run('soul undo');
    expect((await press()).content).toBe('Undone. **Starter** is in use from the next answer on.');
    expect(file()).toBeUndefined();

    await owner().run('soul undo');
    expect((await press()).content).toContain('changed since');
    expect(file()).toBe(`${character('butler').text}\n`);
  });

  test('can still be undone when "Use this" was pressed twice in a row', async () => {
    await start();
    await owner().run('soul presets');
    await pick('butler');
    await Promise.all([owner().press('Use this'), owner().press('Use this')]);

    await owner().press('Undo');
    expect(file()).toBeUndefined();
  });

  test('works on after a restart, with SOUL.md edited by hand meanwhile', async () => {
    await start();
    await owner().run('soul presets');
    await pick('butler');
    const [use] = card().buttons;
    await owner().press('Use this');
    const [undo] = card().buttons;

    await world.restart(() => writeFileSync(world.soulFiles.path, 'You speak in haiku.'));
    await owner().press(undo?.customId ?? '', { forged: true });
    expect(file()).toBeUndefined();
    await owner().run('soul undo');
    expect(file()).toBe('You speak in haiku.\n');

    await owner().press(use?.customId ?? '', { forged: true });
    expect(file()).toBe(`${character('butler').text}\n`);
  });

  test('is the owner\'s alone, whoever presses', async () => {
    await start();
    await owner().run('soul presets');
    await pick('butler');
    await owner().press('Use this');
    const [undo] = card().buttons;
    const inUse = file();

    for (const user of [ALICE, STRANGER]) {
      const someone = world.as(user);
      for (const result of [
        await someone.choose('soul:pick', 'coach', { forged: true }),
        await someone.press('soul:use:coach', { forged: true }),
        await someone.press('soul:back', { forged: true }),
        await someone.press(undo?.customId ?? '', { forged: true }),
      ]) {
        // Who may use the bot is told why not; to anyone else it does not answer.
        if (user === ALICE) expect(result.content).toContain('Only the owner');
        else expect(result.messages).toEqual([]);
        expect(JSON.stringify(result.messages)).not.toContain('Butler');
      }
    }
    expect(file()).toBe(inUse);
  });

  test.each([
    'soul:use:',
    'soul:use:README',
    'soul:use:../SOUL.example',
    'soul:use:nobody',
    'soul:use:butler:extra',
    'soul:use:_starter:extra',
  ])(
    'takes no character from the forged button %s',
    async (customId) => {
      await start();
      const pressed = await owner().press(customId, { forged: true });
      expect(pressed.content).toContain('not there any more');
      expect(pressed.ephemeral).toBe(true);
      expect(file()).toBeUndefined();
    },
  );

  test('is not undone by a forged button, whatever is put around the right id', async () => {
    await start();
    await owner().run('soul presets');
    await pick('butler');
    await owner().press('Use this');
    const [undo] = card().buttons;
    const inUse = file();

    for (const customId of ['soul:undo:', 'soul:undo:x', 'soul:undo:x:y', `${undo?.customId}:x`]) {
      const pressed = await owner().press(customId, { forged: true });
      expect(pressed.content, customId).toContain('does not work any more');
      expect(pressed.ephemeral).toBe(true);
      expect(file()).toBe(inUse);
    }
  });

  test('pings nobody, whoever is named in its text', async () => {
    const presetsPath = folderWith({ 'pirate.md': written({ answers: `Ahoy <@${ALICE.id}>.` }, `Hail <@${ALICE.id}>.`) });
    await start({ presetsPath });

    const answers = [
      await owner().run('soul presets'),
      await pick('pirate'),
      await owner().press('Back'),
      await pick('pirate'),
      await owner().press('Use this'),
      await owner().press('Undo'),
      await owner().run('soul undo'),
      await owner().run('soul view'),
      await owner().run('soul reset'),
    ];
    for (const { messages } of answers) {
      expect(messages).toHaveLength(1);
      expect(messages[0]).toMatchObject({ allowed_mentions: NO_MENTIONS });
    }
  });

  test('leaves out a file with a broken header and offers the others', async () => {
    const presetsPath = folderWith({ 'pirate.md': written(), 'broken.md': written({ tagline: undefined }) });
    await start({ presetsPath });

    await owner().run('soul presets');
    expect(card().selects[0]?.options.map(({ label }) => label)).toEqual(['Starter', 'Pirate']);
    expect(card().content).toContain('could not be read');
    // It answers all the same.
    expect(await prompt()).toContain(starter());
  });

  test('offers the starter alone when the folder is missing, and the bot runs', async () => {
    await start({ presetsPath: '/nowhere/souls' });

    await owner().run('soul presets');
    expect(card().selects[0]?.options.map(({ label }) => label)).toEqual(['Starter']);
    expect(card().content).toContain('could not be read');
    expect((await owner().run('soul view')).content).toContain(starter());
  });

  test('says so when a character was removed after it was shown', async () => {
    const presetsPath = folderWith({ 'pirate.md': written() });
    await start({ presetsPath });
    await owner().run('soul presets');
    await pick('pirate');
    writeFileSync(join(presetsPath, 'pirate.md'), 'no header any more');

    expect((await owner().press('Use this')).content).toContain('not there any more');
    expect(file()).toBeUndefined();
  });

  test('fits what Discord takes with the longest character and with more than a menu holds', async () => {
    const longest = written(
      { name: 'n'.repeat(50), tagline: 't'.repeat(100), asks: 'a'.repeat(200), answers: 'b'.repeat(500) },
      'x'.repeat(SOUL_MAX_CHARS),
    );
    const many = Array.from({ length: 29 }, (_, i): [string, string] => [`c${i + 10}.md`, written()]);
    await start({ presetsPath: folderWith({ 'a.md': longest, ...Object.fromEntries(many) }) });

    await owner().run('soul presets');
    expect(card().selects[0]?.options).toHaveLength(25);
    expect(card().content).toContain('6 more are left out');
    await pick('a');
    const [shown] = card().embeds;
    expect(shown?.description).toHaveLength(SOUL_MAX_CHARS);
    expect(shown?.title.length).toBeLessThanOrEqual(256);
    expect(shown?.fields[0]?.value.length).toBeLessThanOrEqual(1024);
  });

  test('is named by /soul view as long as the text is exactly that of a character', async () => {
    await start();
    writeFileSync(world.soulFiles.path, `${character('night-owl').text}\n`);
    expect((await owner().run('soul view')).content).toMatch(/^\*\*Night owl\*\*/);

    writeFileSync(world.soulFiles.path, `${character('night-owl').text} You love trains.`);
    const own = (await owner().run('soul view')).content;
    expect(own).toMatch(/^\*\*SOUL\.md\*\*/);
    expect(own).not.toContain('Night owl');
  });
});

describe('a file that cannot be read', () => {
  let told: UnreadableCharacter[];
  const lines = (): string[] => told.map(({ file, reason }) => `${file}: ${reason}`);

  /** The personality with a folder of characters, and what it tells of them. */
  const soulWith = (presetsPath: string, options: Partial<SoulOptions> = {}): Soul =>
    new Soul({
      path: join(folderWith({ 'SOUL.md': 'You speak in haiku.' }), 'SOUL.md'),
      examplePath: resolve(__dirname, '..', SOUL_EXAMPLE_FILE),
      presetsPath,
      access: { requireOwner: () => undefined },
      maxChars: SOUL_MAX_CHARS,
      onUnreadable: (left) => told.push(left),
      ...options,
    });
  beforeEach(() => {
    told = [];
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  test('is told of by whatever reads the folder first, and only once', async () => {
    const presetsPath = folderWith({ 'pirate.md': written(), 'broken.md': written({ tagline: undefined }) });
    const soul = soulWith(presetsPath);

    await soul.view(OWNER.id);
    expect(lines()).toEqual([expect.stringMatching(/^broken\.md: [^]*tagline/)]);
    await soul.characters(OWNER.id);
    await soul.use(OWNER.id, 'pirate');
    expect(told).toHaveLength(1);
  });

  test('is told of again when something else is wrong with it, and so is one that broke later', async () => {
    const presetsPath = folderWith({ 'pirate.md': written(), 'broken.md': written({ tagline: undefined }) });
    const soul = soulWith(presetsPath);
    await soul.characters(OWNER.id);

    writeFileSync(join(presetsPath, 'broken.md'), written({ name: undefined }));
    writeFileSync(join(presetsPath, 'pirate.md'), 'no header any more');
    await expect(soul.use(OWNER.id, 'pirate')).rejects.toThrow('not there any more');
    expect(lines().slice(1)).toEqual([
      expect.stringMatching(/^broken\.md: [^]*name/),
      expect.stringMatching(/^pirate\.md: [^]*header between/),
    ]);
  });

  test('can be one whose text is longer than what goes into a prompt', async () => {
    const presetsPath = folderWith({
      'fits.md': written({}, 'x'.repeat(SOUL_MAX_CHARS)),
      'long.md': written({}, 'x'.repeat(SOUL_MAX_CHARS + 1)),
    });

    const { characters } = await soulWith(presetsPath).characters(OWNER.id);
    expect(characters.map(({ id }) => id)).toEqual(['_starter', 'fits']);
    expect(lines()).toEqual([expect.stringMatching(new RegExp(`^long\\.md: [^]*more than ${SOUL_MAX_CHARS}`))]);
  });

  test('can be the whole folder', async () => {
    await soulWith('/nowhere/souls').view(OWNER.id);
    expect(told).toMatchObject([{ file: 'souls/' }]);
  });

  test('is named on the console when nobody asked to be told', async () => {
    const warned = vi.spyOn(console, 'warn').mockReturnValue(undefined);
    const presetsPath = folderWith({ 'broken.md': written({ tagline: undefined }) });

    await soulWith(presetsPath, { onUnreadable: undefined }).view(OWNER.id);
    expect(warned).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/broken\.md[^]*tagline/));
  });
});

test('the menu and the buttons of the characters are closed to everyone but the owner before they run', () => {
  for (const Part of [SoulPicker, SoulUse, SoulUndo]) expect(new Part().middlewares, Part.name).toEqual(['ownerOnly']);
});

describe('the file of a character', () => {
  test('gives its header and its text', () => {
    expect(parseCharacter('pirate', written(), 100)).toEqual({
      id: 'pirate',
      name: 'Pirate',
      tagline: 'Talks like a captain',
      sample: { asks: 'hey', answers: 'Ahoy.' },
      text: 'You are a pirate.',
    });
  });

  test('may come from an editor on Windows, and have a colon in a value', () => {
    const source = `\uFEFF${written({ answers: 'Ahoy: come aboard.' })}`.replaceAll('\n', '\r\n');
    const read = parseCharacter('pirate', source, 100);
    expect(read.sample?.answers).toBe('Ahoy: come aboard.');
    expect(read.text).toBe('You are a pirate.');
  });

  test.each([
    ['no header', 'You are a pirate.', 'header between'],
    ['a header that never ends', '---\nname: Pirate\n', 'header between'],
    ['a line that is no field', written({ asks: 'hey\nand more' }), 'key: value'],
    ['a field twice', written({ asks: 'hey\nname: Other' }), 'twice'],
    ['a field missing', written({ name: undefined }), 'name'],
    ['an empty field', written({ name: '' }), 'name'],
    ['a field nobody knows', written({ colour: 'red' }), 'colour'],
    ['a tagline that no menu can show', written({ tagline: 'x'.repeat(101) }), 'tagline'],
    ['no text', written({}, '  '), 'no text'],
    ['a text that is too long', written({}, 'x'.repeat(101)), 'more than 100'],
  ])('is refused with %s', (_, source, reason) => {
    expect(() => parseCharacter('pirate', source, 100)).toThrow(reason);
  });

  test.each(['Pirate', 'my pirate', '_starter', 'x'.repeat(41), 'a:b'])('may not be called %s.md', (id) => {
    expect(() => parseCharacter(id, written(), 100)).toThrow('small letters');
  });

  test('is read without the README, hidden files and other files, and named when it is a folder', async () => {
    const folder = folderWith({ 'README.md': 'How to', '._pirate.md': '?', 'notes.txt': '?', 'pirate.md': written() });
    mkdirSync(join(folder, 'crew.md'));

    const { characters, unreadable } = await loadCharacters(folder, 100);
    expect(characters.map(({ id }) => id)).toEqual(['pirate']);
    expect(unreadable.map(({ file }) => file)).toEqual(['crew.md']);
  });
});

describe('the characters that come with the bot', () => {
  test('are the starter and five more, none of them left out', async () => {
    const { characters, unreadable } = await loadCharacters(FOLDER, SOUL_MAX_CHARS);
    expect(unreadable).toEqual([]);
    expect(characters.map(({ id }) => id)).toEqual(SHIPPED);
    expect(readdirSync(FOLDER)).toContain('README.md');
    expect(new Set(characters.map(({ name }) => name)).size).toBe(SHIPPED.length);
  });

  test.each(['starter', ...SHIPPED])('%s keeps to its size, its header, the second person and plain text', (id) => {
    // The starter has no header: its whole file is what the model reads.
    const { text, sample } = id === 'starter' ? { text: starter(), sample: undefined } : character(id);

    expect(text.length).toBeGreaterThanOrEqual(900);
    expect(text.length).toBeLessThanOrEqual(1600);
    expect(text).toMatch(/^You are /);
    expect(text).not.toContain('---');
    // Outside of what it says itself, the text talks to the bot and not as the bot.
    expect(text.replace(/"[^"\n]*"/g, '')).not.toMatch(/\b(?:I|I'm|me|my|we|our)\b/);
    // What the prompt explains, and what would ping someone.
    const all = `${text}\n${sample?.asks}\n${sample?.answers}`;
    for (const mark of ['[[', '[#', '[react', '<@', '@everyone']) expect(all).not.toContain(mark);

    const examples = text.match(/^".+" → ".+"$/gm) ?? [];
    expect(examples.length).toBeGreaterThanOrEqual(4);
    expect(examples.length).toBeLessThanOrEqual(5);
  });

  test('each answer the same three messages in their own way', () => {
    const texts = [starter(), ...SHIPPED.map((id) => character(id).text)];
    for (const message of ['hey', 'I failed my exam today', 'can you fix my regex?']) {
      const answers = texts.map((text) => text.split('\n').find((line) => line.startsWith(`"${message}" → "`)));
      expect(answers).not.toContain(undefined);
      expect(new Set(answers).size).toBe(texts.length);
    }
  });
});
