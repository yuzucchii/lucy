import { PermissionFlagsBits } from 'seyfert';
import { describe, expect, test } from 'vitest';
import {
  BOT_PERMISSIONS,
  inviteUrl,
  missingPermissions,
  NEEDED_PERMISSIONS,
  type NeededPermission,
} from '../src/discord/invite';
import { ALL_PERMISSIONS } from '../src/discord/permissions';

const namesOf = (permissions: readonly NeededPermission[]): string[] => permissions.map(({ name }) => name);

describe('the invite link', () => {
  test('adds the bot and its commands to a server', () => {
    const url = new URL(inviteUrl('123456789'));

    expect(url.origin + url.pathname).toBe('https://discord.com/oauth2/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: '123456789',
      scope: 'bot applications.commands',
      permissions: String(BOT_PERMISSIONS),
      integration_type: '0',
    });
  });

  test('asks for what the bot does and for nothing else', () => {
    const bits = [
      1n << 4n, // Manage Channels
      1n << 6n, // Add Reactions
      1n << 10n, // View Channels
      1n << 11n, // Send Messages
      1n << 14n, // Embed Links
      1n << 15n, // Attach Files
      1n << 16n, // Read Message History
      1n << 20n, // Connect
      1n << 28n, // Manage Roles
      1n << 29n, // Manage Webhooks
      1n << 38n, // Send Messages in Threads
    ];

    expect(BOT_PERMISSIONS).toBe(bits.reduce((all, bit) => all | bit, 0n));
    expect(BOT_PERMISSIONS & PermissionFlagsBits.Administrator).toBe(0n);
  });

  test('has each permission once, by its name and with what it is for', () => {
    const names = namesOf(NEEDED_PERMISSIONS);

    expect(new Set(names).size).toBe(names.length);
    expect(new Set(NEEDED_PERMISSIONS.map(({ bit }) => bit)).size).toBe(names.length);
    for (const { name, purpose } of NEEDED_PERMISSIONS) {
      expect(name).toMatch(/^[A-Z]/);
      expect(purpose).not.toBe('');
    }
  });
});

describe('the permissions the bot was not given', () => {
  test('are all of them when it has none', () => {
    expect(missingPermissions(0n)).toEqual(NEEDED_PERMISSIONS);
  });

  test('are none when it has those of the link, whatever else it has', () => {
    expect(missingPermissions(BOT_PERMISSIONS)).toEqual([]);
    expect(missingPermissions(BOT_PERMISSIONS | PermissionFlagsBits.BanMembers)).toEqual([]);
  });

  test('are those it lacks, and only what it needs', () => {
    const held = BOT_PERMISSIONS & ~(PermissionFlagsBits.AddReactions | PermissionFlagsBits.SendMessages);

    expect(namesOf(missingPermissions(held))).toEqual(['Send Messages', 'Add Reactions']);
    expect(namesOf(missingPermissions(held | PermissionFlagsBits.BanMembers))).toEqual(['Send Messages', 'Add Reactions']);
  });

  test('are none for an administrator, who may do everything', () => {
    expect(missingPermissions(PermissionFlagsBits.Administrator)).toEqual([]);
    expect(missingPermissions(ALL_PERMISSIONS)).toEqual([]);
  });
});
