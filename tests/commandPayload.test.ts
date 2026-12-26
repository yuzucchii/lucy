import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import * as commands from '../src/commands';
import { refusedByDiscord } from './discordCommandRules';
import { setup } from './fakeDiscord';

const GUILD_COMMANDS = /\/applications\/[^/]+\/guilds\/\d+\/commands$/;

/** The body the running bot sends when Discord names a server it is in, as it goes over the wire. */
async function sent(): Promise<unknown> {
  const world = await setup({ databasePath: join(mkdtempSync(join(tmpdir(), 'payload-')), 'bot.db') });
  let body: unknown;
  world.bot.rest.intercept('PUT', GUILD_COMMANDS, (pending) => {
    body = JSON.parse(JSON.stringify(pending.body));
    return [];
  });
  await world.bot.emit('RAW_GUILD_CREATE', {
    id: '650000000000000001',
    name: 'Home',
    joined_at: '2026-01-01T00:00:00.000Z',
    channels: [],
    roles: [],
  });
  await world.services.agentChannels.stop();
  await world.bot.close();
  await world.services.store.close();
  return body;
}

const text = { type: 3, name: 'text', description: 'Some text' };
const valid = { type: 1, name: 'say', description: 'Say something', options: [text] };

describe('what is sent to register the commands', () => {
  test('holds every command and breaks none of the rules Discord publishes', async () => {
    const body = await sent();

    expect(body).toHaveLength(Object.keys(commands).length);
    expect(refusedByDiscord(body)).toEqual([]);
  });

  test.each([
    ['a name with capitals', [{ ...valid, name: 'Say' }]],
    ['a name with a space', [{ ...valid, name: 'say it' }]],
    ['a name over 32 characters', [{ ...valid, name: 'a'.repeat(33) }]],
    ['a description over 100 characters', [{ ...valid, description: 'a'.repeat(101) }]],
    ['no description', [{ ...valid, description: '' }]],
    ['two commands of one name', [valid, valid]],
    ['101 commands', Array.from({ length: 101 }, (_, index) => ({ ...valid, name: `say${index}` }))],
    ['26 options', [{ ...valid, options: Array.from({ length: 26 }, (_, i) => ({ ...text, name: `text${i}` })) }]],
    ['two options of one name', [{ ...valid, options: [text, text] }]],
    ['a required option last', [{ ...valid, options: [text, { ...text, name: 'more', required: true }] }]],
    ['subcommands next to options', [{ ...valid, options: [text, { type: 1, name: 'loud', description: 'Loudly' }] }]],
    [
      'an option over 6000 characters',
      [{ ...valid, options: [{ ...text, max_length: 6001 }] }],
    ],
    [
      '26 choices',
      [{ ...valid, options: [{ ...text, choices: Array.from({ length: 26 }, (_, i) => ({ name: `${i}`, value: `${i}` })) }] }],
    ],
    [
      'over 8000 characters in all',
      [
        {
          ...valid,
          options: Array.from({ length: 4 }, (_, i) => ({
            ...text,
            name: `text${i}`,
            choices: Array.from({ length: 25 }, (_, j) => ({ name: `${j}`.padEnd(100, 'a'), value: `${j}` })),
          })),
        },
      ],
    ],
    ['permissions that are not a bit set', [{ ...valid, default_member_permissions: 'admin' }]],
  ])('would be caught with %s', (_, body) => {
    expect(refusedByDiscord(body)).not.toEqual([]);
  });

  test('accepts a command that keeps the rules', () => {
    expect(refusedByDiscord([valid])).toEqual([]);
  });
});
