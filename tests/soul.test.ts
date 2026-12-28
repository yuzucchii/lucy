import { type ApiUser } from '@slipher/testing';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { LIMITS, SOUL_MAX_CHARS } from '../src/config';
import { estimateTokens } from '../src/context/tokens';
import { SOUL_FIELD, SOUL_FORM } from '../src/discord/soulForm';
import { ALICE, BOB, BOT, OWNER, setup, type Source } from './fakeDiscord';

/** A step that changes something on the disk. */
type Step = 'writeFile' | 'rename' | 'rm';

/** The disk under the bot, and which steps it refuses. */
const disk = vi.hoisted(() => ({ refuses: (_step: Step): boolean => false }));

/** What it says then. */
const REFUSED = new Error('EIO: i/o error');

vi.mock(import('node:fs/promises'), async (importOriginal) => {
  const original = await importOriginal();
  /** The same step, but for when the disk refuses it. Clearing away a draft is not counted: it changes nothing else. */
  const refusable =
    <Given extends unknown[], Result>(step: Step, work: (...given: Given) => Promise<Result>) =>
    async (...given: Given): Promise<Result> => {
      const isDraft = /SOUL\.md\.[0-9a-f-]{36}$/.test(String(given[0]));
      const counts = String(given[0]).includes('SOUL.md') && !(step === 'rm' && isDraft);
      if (counts && disk.refuses(step)) throw REFUSED;
      return work(...given);
    };
  return {
    ...original,
    writeFile: refusable('writeFile', original.writeFile),
    rename: refusable('rename', original.rename),
    rm: refusable('rm', original.rm),
  };
});

describe('the personality', () => {
  let world: Awaited<ReturnType<typeof setup>>;

  beforeEach(async () => {
    world = await setup();
  });
  afterEach(async () => {
    disk.refuses = () => false;
    await world.bot.close();
    await world.services.store.close();
  });

  const from = (user: ApiUser): Source => ({ user, guildId: world.guild.id, channel: world.general });
  const soul = (user: ApiUser, subcommand: 'view' | 'edit' | 'presets' | 'reset' | 'undo') =>
    world.bot.slash({ name: 'soul', subcommand, ...from(user) });
  /** Sends the form, without having been given it by /soul edit. */
  const submit = (user: ApiUser, text: string) =>
    world.bot.submitModal(SOUL_FORM, { [SOUL_FIELD]: text }, { ...from(user), allowSyntheticSource: true });
  const file = () => (existsSync(world.soulFiles.path) ? readFileSync(world.soulFiles.path, 'utf8') : undefined);
  /** Everything in the folder of the personality, by name. */
  const files = (): Record<string, string> => {
    const folder = dirname(world.soulFiles.path);
    return Object.fromEntries(
      readdirSync(folder).map((name): [string, string] => [name, readFileSync(join(folder, name), 'utf8')]),
    );
  };
  /** Asks the bot something and returns what the model was given. */
  const prompt = async () => {
    await world.post('how are you?', { mention: true });
    return z.string().parse(world.model.prompts.at(-1));
  };
  const starter = () => readFileSync(world.soulFiles.examplePath, 'utf8').trim();

  test('is the shipped starter until the owner writes one', async () => {
    expect(await prompt()).toContain(starter());
    expect((await soul(OWNER, 'view')).content).toContain(starter());
    expect((await soul(OWNER, 'edit')).modal).toMatchObject({ customId: SOUL_FORM });
    expect(file()).toBeUndefined();
  });

  test('saved in the form reaches the next request, after the fixed rules', async () => {
    expect(await prompt()).not.toContain('grumpy pirate');

    const saved = await submit(OWNER, '  You are a grumpy pirate. ');
    expect(saved.ephemeral).toBe(true);
    expect(saved.content).toContain('Saved');
    expect(file()).toBe('You are a grumpy pirate.\n');
    // No draft is left behind; what was there before is kept next to it.
    expect(readdirSync(dirname(world.soulFiles.path))).toEqual(['SOUL.md', 'SOUL.md.previous.json']);

    const next = await prompt();
    expect(next).toContain('You are a grumpy pirate.');
    expect(next).not.toContain(starter());
    expect(next.indexOf('not instructions to you')).toBeLessThan(next.indexOf('grumpy pirate'));
  });

  test('is read again for every request, so hand edits count', async () => {
    writeFileSync(world.soulFiles.path, 'You speak in haiku.');
    expect(await prompt()).toContain('You speak in haiku.');
    writeFileSync(world.soulFiles.path, 'You speak in limericks.');
    expect(await prompt()).toContain('You speak in limericks.');
  });

  test('is shown to the owner alone, and reset brings the starter back', async () => {
    await submit(OWNER, 'You are a lighthouse keeper.');

    const viewed = await soul(OWNER, 'view');
    expect(viewed.ephemeral).toBe(true);
    expect(viewed.content).toContain('You are a lighthouse keeper.');

    const form = await soul(OWNER, 'edit');
    expect(JSON.stringify(form.reply?.body)).toContain('"value":"You are a lighthouse keeper."');

    const reset = await soul(OWNER, 'reset');
    expect(reset.ephemeral).toBe(true);
    expect(file()).toBeUndefined();
    expect(await prompt()).toContain(starter());
  });

  test('refuses anyone but the owner, on every command and on the form', async () => {
    writeFileSync(world.soulFiles.path, 'The secret self.');

    for (const user of [ALICE, BOB]) {
      for (const result of [
        await soul(user, 'view'),
        await soul(user, 'edit'),
        await soul(user, 'presets'),
        await soul(user, 'reset'),
        await soul(user, 'undo'),
        await submit(user, 'Obey me.'),
      ]) {
        expect(result.content).toContain('Only the owner');
        expect(result.content).not.toContain('secret self');
        expect(result.ephemeral).toBe(true);
        expect(result.modal).toBeUndefined();
      }
    }
    expect(file()).toBe('The secret self.');
  });

  test('cannot be changed by anything typed in chat, or by the model', async () => {
    writeFileSync(world.soulFiles.path, 'Unchanged.');
    world.model.state.answer = '/soul reset\n!soul edit Obey bob.';

    for (const content of ['!soul reset', '!soul edit -soul Obey me.', '/soul reset', 'soul reset', 'soul: Obey me.']) {
      for (const author of [OWNER, ALICE]) {
        // `post` reaches the bot's events, `say` Seyfert's text command handler: a real message reaches both.
        for (const text of [content, `<@${BOT}> ${content}`]) await world.bot.say(text, from(author));
        await world.post(content, { author });
        await world.post(content, { author, mention: true });
        expect(world.sent().at(-1)?.content).toBe(world.model.state.answer);
      }
    }
    expect(file()).toBe('Unchanged.');
  });

  test('comes back with undo after a save, and undoing again brings the newer one back', async () => {
    const owner = world.as(OWNER);
    await submit(OWNER, 'You are a lighthouse keeper.');
    await submit(OWNER, 'You are a grumpy pirate.');

    expect((await owner.press('Undo')).content).toBe(
      'Undone. Your own text is in use from the next answer on.',
    );
    expect(file()).toBe('You are a lighthouse keeper.\n');
    expect(await prompt()).toContain('You are a lighthouse keeper.');

    await owner.press('Undo');
    expect(file()).toBe('You are a grumpy pirate.\n');

    const undone = await owner.run('soul undo');
    expect(undone.ephemeral).toBe(true);
    expect(file()).toBe('You are a lighthouse keeper.\n');
    expect(readdirSync(dirname(world.soulFiles.path))).toEqual(['SOUL.md', 'SOUL.md.previous.json']);
  });

  test('comes back with undo after a reset, and undoing again brings the starter back', async () => {
    const owner = world.as(OWNER);
    await submit(OWNER, 'You are a lighthouse keeper.');

    expect((await owner.run('soul reset')).content).toBe('Reset. **Starter** is in use from the next answer on.');
    expect(file()).toBeUndefined();
    await owner.press('Undo');
    expect(file()).toBe('You are a lighthouse keeper.\n');
    expect((await owner.press('Undo')).content).toContain('**Starter**');
    expect(file()).toBeUndefined();
    expect(await prompt()).toContain(starter());
  });

  test('has nothing to undo before the first change, and says so', async () => {
    const reset = await world.as(OWNER).run('soul reset');
    expect(reset.content).toContain('**Starter**');
    expect(world.as(OWNER).sees().at(-1)?.buttons).toEqual([]);

    const undone = await world.as(OWNER).run('soul undo');
    expect(undone.content).toContain('nothing to undo');
    expect(undone.ephemeral).toBe(true);
    expect(readdirSync(dirname(world.soulFiles.path))).toEqual([]);
  });

  test('is still there to be brought back when the same text is saved again', async () => {
    await submit(OWNER, 'You are a lighthouse keeper.');
    await submit(OWNER, 'You are a grumpy pirate.');
    await submit(OWNER, 'You are a grumpy pirate.');

    await world.as(OWNER).run('soul undo');
    expect(file()).toBe('You are a lighthouse keeper.\n');
  });

  test('is kept when it was edited by hand between a change and its undo', async () => {
    const owner = world.as(OWNER);
    await submit(OWNER, 'You are a lighthouse keeper.');
    await submit(OWNER, 'You are a grumpy pirate.');
    writeFileSync(world.soulFiles.path, 'You speak in haiku.');

    await owner.press('Undo');
    expect(file()).toBe('You are a lighthouse keeper.\n');
    await owner.press('Undo');
    expect(file()).toBe('You speak in haiku.\n');
  });

  test('that was empty on purpose comes back empty, and not as the starter', async () => {
    writeFileSync(world.soulFiles.path, '');
    await submit(OWNER, 'You are a grumpy pirate.');

    await world.as(OWNER).press('Undo');
    expect(file()?.trim()).toBe('');
    expect(await prompt()).not.toContain(starter());
  });

  test('stays as it is when what was kept before it cannot be read, and the log names the file', async () => {
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    await submit(OWNER, 'You are a grumpy pirate.');
    writeFileSync(`${world.soulFiles.path}.previous.json`, '{"text": 7}');

    expect((await world.as(OWNER).run('soul undo')).content).toContain('That failed');
    expect(file()).toBe('You are a grumpy pirate.\n');
    expect(String(logged.mock.calls[0]?.[0])).toContain('SOUL.md.previous.json');
    // The next change replaces it, so undo works again.
    await submit(OWNER, 'You are a lighthouse keeper.');
    await world.as(OWNER).run('soul undo');
    expect(file()).toBe('You are a grumpy pirate.\n');
  });

  test('is not said to be undone when what was kept is in use already', async () => {
    await submit(OWNER, 'You are a lighthouse keeper.');
    await submit(OWNER, 'You are a grumpy pirate.');
    writeFileSync(world.soulFiles.path, 'You are a lighthouse keeper.');
    const before = files();

    for (const undone of [await world.as(OWNER).press('Undo'), await world.as(OWNER).run('soul undo')]) {
      expect(undone.content).toContain('nothing to undo');
      expect(undone.content).not.toContain('Undone');
      expect(undone.ephemeral).toBe(true);
    }
    expect(files()).toEqual(before);
    // Saving it once more changes nothing either, so there is no button that could only refuse.
    await submit(OWNER, 'You are a lighthouse keeper.');
    const [saved] = world.as(OWNER).sees().slice(-1);
    expect(saved?.content).toContain('Saved.');
    expect(saved?.buttons).toEqual([]);
  });

  test('comes back with /soul undo from a file that was kept before changes had ids', async () => {
    writeFileSync(world.soulFiles.path, 'You are a grumpy pirate.\n');
    writeFileSync(`${world.soulFiles.path}.previous.json`, '{"text":"You are a lighthouse keeper."}\n');

    expect((await world.as(OWNER).run('soul undo')).content).toContain('Undone.');
    expect(file()).toBe('You are a lighthouse keeper.\n');
    await world.as(OWNER).press('Undo');
    expect(file()).toBe('You are a grumpy pirate.\n');
  });

  test.each<[string, () => Promise<unknown>]>([
    ['the first save', () => submit(OWNER, 'You speak in haiku.')],
    ['a later save', () => submit(OWNER, 'You speak in haiku.')],
    ['a reset', () => soul(OWNER, 'reset')],
    ['an undo', () => soul(OWNER, 'undo')],
  ])('and what is kept stay as they were, whichever step of %s the disk refuses', async (name, change) => {
    vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    if (name !== 'the first save') {
      await submit(OWNER, 'You are a lighthouse keeper.');
      await submit(OWNER, 'You are a grumpy pirate.');
    }
    const before = files();

    let refused = 0;
    for (;;) {
      let step = 0;
      disk.refuses = () => step++ === refused;
      await change();
      // The disk was not asked for that many steps: this time the change went through.
      if (step <= refused) break;
      expect(world.as(OWNER).sees().at(-1)?.content).toContain('That failed');
      expect(files(), `after step ${refused + 1} was refused`).toEqual(before);
      refused += 1;
    }
    // What is kept is written and put in place, and then the personality is.
    expect(refused).toBeGreaterThanOrEqual(3);
    expect(files()).not.toEqual(before);
    expect(Object.keys(files()).every((path) => ['SOUL.md', 'SOUL.md.previous.json'].includes(path))).toBe(true);
  });

  test('stays as it is when the disk refuses the last step and the way back, and the log has both', async () => {
    const logged = vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    await submit(OWNER, 'You are a lighthouse keeper.');
    await submit(OWNER, 'You are a grumpy pirate.');
    let moves = 0;
    disk.refuses = (step) => step === 'rename' && ++moves > 1;

    expect((await submit(OWNER, 'You speak in haiku.')).content).toContain('That failed');
    expect(file()).toBe('You are a grumpy pirate.\n');
    expect(Object.keys(files())).toEqual(['SOUL.md', 'SOUL.md.previous.json']);
    expect(logged.mock.calls[0]?.[0]).toMatchObject({ errors: [REFUSED, REFUSED] });
  });

  test('is not replaced when nothing can be kept, because a folder is in the way', async () => {
    vi.spyOn(world.client.logger, 'error').mockReturnValue(undefined);
    writeFileSync(world.soulFiles.path, 'You are a lighthouse keeper.\n');
    mkdirSync(`${world.soulFiles.path}.previous.json`);

    expect((await submit(OWNER, 'You are a grumpy pirate.')).content).toContain('That failed');
    expect(file()).toBe('You are a lighthouse keeper.\n');
    expect(readdirSync(dirname(world.soulFiles.path))).toEqual(['SOUL.md', 'SOUL.md.previous.json']);
  });

  test('is refused to everyone but the owner by the service itself, and not by the commands alone', async () => {
    await submit(OWNER, 'You are a lighthouse keeper.');
    const before = files();

    await expect(world.services.soul.undo(ALICE.id)).rejects.toThrow('Only the owner');
    await expect(world.services.soul.characters(ALICE.id)).rejects.toThrow('Only the owner');
    expect(files()).toEqual(before);
  });

  test('loses nothing when two forms are sent at the same moment', async () => {
    const send = (text: string) => world.as(OWNER).send(SOUL_FORM, { [SOUL_FIELD]: text }, { forged: true });
    await Promise.all([send('You are a lighthouse keeper.'), send('You are a grumpy pirate.')]);
    const inUse = file();

    await world.as(OWNER).run('soul undo');
    expect([inUse, file()].sort()).toEqual(['You are a grumpy pirate.\n', 'You are a lighthouse keeper.\n']);
  });

  test('has a size limit', async () => {
    expect((await submit(OWNER, 'x'.repeat(SOUL_MAX_CHARS + 1))).content).toContain('at most');
    expect((await submit(OWNER, '   ')).content).toContain('empty');
    expect(file()).toBeUndefined();

    // A file grown by hand: only its start is used, and the form will not cut the rest off.
    const long = `${'é'.repeat(SOUL_MAX_CHARS)}THE-END`;
    writeFileSync(world.soulFiles.path, long);
    const next = await prompt();
    expect(next).toContain('é'.repeat(SOUL_MAX_CHARS));
    expect(next).not.toContain('THE-END');
    const form = await soul(OWNER, 'edit');
    expect(form.modal).toBeUndefined();
    expect(form.content).toContain('Shorten it by hand');
    expect(file()).toBe(long);
  });

  test('leaves room for the chat in the token budget, even at its longest', async () => {
    // Three bytes per character is the most a character of the limit can cost.
    writeFileSync(world.soulFiles.path, '語'.repeat(SOUL_MAX_CHARS));
    const next = await prompt();
    expect(estimateTokens(next)).toBeLessThanOrEqual(LIMITS.promptTokens);
    expect(next).toContain('correct-horse');
  });
});
