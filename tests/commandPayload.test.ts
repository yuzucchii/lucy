import { SubCommand } from 'seyfert';
import { describe, expect, test } from 'vitest';
import { type Handler, handlersIn } from './botHandlers';
import { refusedByDiscord } from './discordCommandRules';
import { setup } from './fakeDiscord';

const GUILD_COMMANDS = /\/applications\/[^/]+\/guilds\/\d+\/commands$/;

/** The body the running bot sends when Discord names a server it is in, as it goes over the wire. */
async function sent(): Promise<unknown> {
  const world = await setup();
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
  await world.close();
  return body;
}

/** Whether a file of the commands folder holds only a part of a command that another file declares. */
const isPart = ({ handler }: Handler): boolean =>
  typeof handler === 'function' && handler.prototype instanceof SubCommand;

const text = { type: 3, name: 'text', description: 'Some text' };
const valid = { type: 1, name: 'say', description: 'Say something', options: [text] };
/** The entries of the menu of a person and of that of a message, as Seyfert sends them. */
const menu = { type: 2, name: 'Show Profile', description: '' };
const messageMenu = { type: 3, name: 'Remind me of this', description: '' };

/** As many entries of a menu as asked for. */
const menus = (type: number, count: number): object[] =>
  Array.from({ length: count }, (_, i) => ({ ...menu, type, name: `Entry ${i}` }));

describe('what is sent to register the commands', () => {
  test('holds every command and menu of the folder and breaks none of the rules Discord publishes', async () => {
    const [body, handlers] = [await sent(), await handlersIn('commands')];

    expect(handlers.length).toBeGreaterThan(0);
    expect(body).toHaveLength(handlers.filter((handler) => !isPart(handler)).length);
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
    ['a menu without a name', [{ ...menu, name: '' }]],
    ['a menu with a name over 32 characters', [{ ...menu, name: 'a'.repeat(33) }]],
    ['a menu with a description', [{ ...menu, description: 'Shows it' }]],
    ['a menu with options', [{ ...messageMenu, options: [text] }]],
    ['two menus of one kind with one name', [menu, menu]],
    ['16 menus of people', menus(2, 16)],
    ['16 menus of messages', menus(3, 16)],
    ['a kind of command that nobody can type or choose', [{ ...valid, type: 4 }]],
  ])('would be caught with %s', (_, body) => {
    expect(refusedByDiscord(body)).not.toEqual([]);
  });

  test('accepts a command that keeps the rules', () => {
    expect(refusedByDiscord([valid])).toEqual([]);
  });

  test('accepts menus with spaces and capitals, as many of each kind as there may be, beside 100 commands', () => {
    const commands = Array.from({ length: 100 }, (_, i) => ({ ...valid, name: `say${i}` }));

    expect(refusedByDiscord([menu, messageMenu])).toEqual([]);
    // A command, a person's menu and a message's menu do not get in each other's way.
    const sameName = { ...menu, name: 'say0' };
    expect(refusedByDiscord([...commands, sameName, ...menus(2, 14), ...menus(3, 15)])).toEqual([]);
  });
});
