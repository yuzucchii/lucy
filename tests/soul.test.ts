import { type ApiUser } from '@slipher/testing';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { z } from 'zod';
import { LIMITS, SOUL_MAX_CHARS } from '../src/config';
import { estimateTokens } from '../src/context/tokens';
import { SOUL_FIELD, SOUL_FORM } from '../src/discord/soulForm';
import { ALICE, BOB, BOT, OWNER, setup, type Source } from './fakeDiscord';

describe('the personality', () => {
  let world: Awaited<ReturnType<typeof setup>>;

  beforeEach(async () => {
    world = await setup();
  });
  afterEach(async () => {
    await world.bot.close();
    await world.services.store.close();
  });

  const from = (user: ApiUser): Source => ({ user, guildId: world.guild.id, channel: world.general });
  const soul = (user: ApiUser, subcommand: 'view' | 'edit' | 'reset') =>
    world.bot.slash({ name: 'soul', subcommand, ...from(user) });
  /** Sends the form, without having been given it by /soul edit. */
  const submit = (user: ApiUser, text: string) =>
    world.bot.submitModal(SOUL_FORM, { [SOUL_FIELD]: text }, { ...from(user), allowSyntheticSource: true });
  const file = () => (existsSync(world.soulFiles.path) ? readFileSync(world.soulFiles.path, 'utf8') : undefined);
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
    // No draft is left behind.
    expect(readdirSync(dirname(world.soulFiles.path))).toEqual(['SOUL.md']);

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
        await soul(user, 'reset'),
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
