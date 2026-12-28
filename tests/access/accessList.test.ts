import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  type AccessChange,
  AccessList,
  type AccessListOptions,
  type AccessSubject,
  type Actor,
  PERMISSION_TEXTS,
  permissionsOf,
} from '../../src/access';
import { type Database, openDatabase } from '../../src/database';
import type { Prisma } from '../../src/generated/prisma/client';
import { type AccessEntry, getAccessEntries, type Permission, PERMISSIONS, saveAccessEntry } from '../../src/models/accessEntry';
import { Refusal } from '../../src/refusal';
import { makeAccessEntry } from '../factories/accessEntry';

const OWNER = '800000000000000003';
const ALICE = '800000000000000001';
const BOB = '800000000000000002';
const GUILD = '900000000000000001';
const OTHER_GUILD = '900000000000000002';
const HELPERS = '900000000000000051';
const READERS = '900000000000000052';
const NOW = Date.UTC(2026, 5, 1, 12);

const person = (id: string): AccessSubject => ({ kind: 'user', id });
const role = (id: string, guildId: string = GUILD): AccessSubject => ({ kind: 'role', id, guildId });
const actor = (id: string, ...roleIds: string[]): Actor => ({ id, roleIds: [...roleIds, GUILD] });
const sorted = (permissions: Iterable<Permission> | undefined): string[] => [...(permissions ?? [])].sort();

const MEMBER: readonly Permission[] = ['chat', 'web', 'files', 'reminders'];
const ADMIN: readonly Permission[] = [...MEMBER, 'knowledge', 'status', 'agents'];

describe('the list of who may use the bot', () => {
  let database: Database;
  let list: AccessList;
  let now: number;

  const open = (options: AccessListOptions = {}, ownerId: string | undefined = OWNER): Promise<AccessList> =>
    AccessList.open(database, ownerId, { now: () => now, ...options });
  const save = (subject: AccessSubject, change: AccessChange): Promise<AccessEntry> => list.save(OWNER, subject, change);
  /** Puts rows into the database as something other than the list might have. */
  const store = (...entries: AccessEntry[]): Promise<void> =>
    database.run(async (db: Prisma.TransactionClient): Promise<void> => {
      for (const entry of entries) await saveAccessEntry(db, entry);
    });
  const stored = (): Promise<AccessEntry[]> => database.run((db: Prisma.TransactionClient) => getAccessEntries(db));

  beforeEach(async () => {
    now = NOW;
    database = await openDatabase(':memory:');
    list = await open();
  });
  afterEach(async () => {
    list.stop();
    await database.close();
  });

  describe('the owner', () => {
    test('may do everything, without a limit or an end', () => {
      expect(list.standing(actor(OWNER))).toMatchObject({
        level: 'owner',
        dailyQuestions: null,
        expiresAt: null,
        source: { kind: 'owner' },
      });
      expect(sorted(list.standing(actor(OWNER))?.permissions)).toEqual(sorted(PERMISSIONS));
      expect(list.isOwner(OWNER)).toBe(true);
      expect(() => list.requireOwner(OWNER)).not.toThrow();
    });

    test.each<AccessChange>([{ level: 'admin' }, { level: 'member' }, { level: 'blocked' }])(
      'gets no entry, not even %o',
      async (change) => {
        await expect(save(person(OWNER), change)).rejects.toThrow('DISCORD_OWNER_ID');
        await expect(list.remove(OWNER, person(OWNER))).rejects.toThrow('DISCORD_OWNER_ID');
        expect(await stored()).toEqual([]);
      },
    );

    test('is not held back by an entry from when somebody else was the owner', async () => {
      await store(makeAccessEntry({ subjectId: OWNER, level: 'blocked' }));
      list = await open();

      expect(list.can(actor(OWNER), 'agents')).toBe(true);
      expect(list.list(OWNER)).toEqual([]);
      expect(list.audience(GUILD, 'chat')).toEqual({ users: [OWNER], roles: [], shutOut: [] });
    });

    test('is nobody when the host names none, whatever the id', async () => {
      const ownerless = await AccessList.open(database, undefined);

      for (const id of ['', 'undefined', OWNER]) {
        expect(ownerless.isOwner(id)).toBe(false);
        expect(ownerless.standing(actor(id))).toBeUndefined();
        await expect(ownerless.save(id, person(ALICE), { level: 'admin' })).rejects.toThrow('Only the owner');
      }
      expect(ownerless.audience(GUILD, 'chat').users).toEqual([]);
    });

    test('alone changes and reads the entries', async () => {
      await save(person(BOB), { level: 'admin' });

      await expect(list.save(BOB, person(ALICE), { level: 'member' })).rejects.toThrow('Only the owner');
      await expect(list.save(BOB, person(BOB), { level: 'admin', dailyQuestions: 9 })).rejects.toThrow(Refusal);
      await expect(list.remove(BOB, person(BOB))).rejects.toThrow('Only the owner');
      expect(() => list.list(BOB)).toThrow('Only the owner');
      expect(await stored()).toHaveLength(1);
    });
  });

  describe('a level', () => {
    test.each([
      ['member', MEMBER],
      ['admin', ADMIN],
    ] as const)('%s is this set of permissions', async (level, permissions) => {
      await save(person(ALICE), { level });

      expect(list.standing(actor(ALICE))).toMatchObject({ level, source: { kind: 'entries' } });
      expect(sorted(list.standing(actor(ALICE))?.permissions)).toEqual(sorted(permissions));
      expect(list.levelOf(ALICE)).toBe(level);
      expect(list.isOwner(ALICE)).toBe(false);
    });

    test('takes every single permission added to it or taken away, and no other changes', async () => {
      for (const level of ['member', 'admin'] as const) {
        for (const permission of PERMISSIONS.filter((one) => one !== 'chat')) {
          await save(person(ALICE), { level, granted: [permission] });
          expect(sorted(list.standing(actor(ALICE))?.permissions)).toEqual(
            sorted(new Set([...permissionsOf(level), permission])),
          );
          await save(person(ALICE), { level, withheld: [permission] });
          expect(sorted(list.standing(actor(ALICE))?.permissions)).toEqual(
            sorted([...permissionsOf(level)].filter((one) => one !== permission)),
          );
        }
      }
    });

    test('keeps chat, which can be neither added nor taken away, and no permission in both lists', async () => {
      await expect(save(person(ALICE), { level: 'member', granted: ['chat'] })).rejects.toThrow('Chat comes with every');
      await expect(save(person(ALICE), { level: 'member', withheld: ['chat'] })).rejects.toThrow('Block or remove');
      await expect(save(person(ALICE), { level: 'member', granted: ['web'], withheld: ['web'] })).rejects.toThrow(
        'both added and taken away: Web search',
      );
      expect(list.standing(actor(ALICE))).toBeUndefined();
    });

    test('names what is missing to whoever lacks it, and who can give it', async () => {
      await save(person(ALICE), { level: 'member' });

      expect(list.refusal(actor(ALICE), 'web')).toBeUndefined();
      expect(list.refusal(actor(ALICE), 'status')).toBe(
        'That takes the permission "Status". Only the owner of this bot can give it to you.',
      );
      expect(() => list.require(actor(ALICE), 'agents')).toThrow(Refusal);
      expect(() => list.require(actor(BOB), 'chat')).toThrow('You may not use this bot.');
      expect(() => list.requireOwner(ALICE)).toThrow('Only the owner');
    });

    test('has a name and one sentence for people for each permission', () => {
      expect(new Set(Object.values(PERMISSION_TEXTS).map(({ name }) => name)).size).toBe(PERMISSIONS.length);
      for (const { sentence } of Object.values(PERMISSION_TEXTS)) expect(sentence).toMatch(/^[A-Z][^.]+\.$/);
    });
  });

  describe('a role', () => {
    test('lets in whoever has it, and nobody without it', async () => {
      await save(role(HELPERS), { level: 'member' });

      expect(sorted(list.standing(actor(ALICE, HELPERS))?.permissions)).toEqual(sorted(MEMBER));
      expect(list.standing(actor(ALICE, READERS))).toBeUndefined();
      expect(list.standing(actor(ALICE))).toBeUndefined();
      // Whoever has the id of the role is not the role.
      expect(list.standing(actor(HELPERS))).toBeUndefined();
      expect(list.levelOf(ALICE)).toBeUndefined();
    });

    test('counts together with the others someone has: all permissions, the most generous limit, the latest end', async () => {
      await save(role(HELPERS), { level: 'member', withheld: ['web', 'files'], dailyQuestions: 5, expiresAt: NOW + 10 });
      await save(role(READERS), { level: 'member', withheld: ['web', 'reminders'], dailyQuestions: 20, expiresAt: NOW + 20 });

      const both = list.standing(actor(ALICE, HELPERS, READERS));
      expect(both).toMatchObject({ level: 'member', dailyQuestions: 20, expiresAt: NOW + 20 });
      expect(sorted(both?.permissions)).toEqual(['chat', 'files', 'reminders']);
      expect(both?.source).toMatchObject({ entries: [{ subjectId: HELPERS }, { subjectId: READERS }] });

      now = NOW + 10;
      expect(list.standing(actor(ALICE, HELPERS, READERS))).toMatchObject({ dailyQuestions: 20 });
      expect(list.can(actor(ALICE, HELPERS, READERS), 'reminders')).toBe(false);

      await save(role(HELPERS), { level: 'member' });
      expect(list.standing(actor(ALICE, READERS, HELPERS))).toMatchObject({ dailyQuestions: null, expiresAt: null });
    });

    test('says nothing about someone who has an entry of their own', async () => {
      await save(role(HELPERS), { level: 'member' });
      await save(person(ALICE), { level: 'member', withheld: ['web'], dailyQuestions: 3 });

      expect(list.can(actor(ALICE, HELPERS), 'web')).toBe(false);
      expect(list.standing(actor(ALICE, HELPERS))?.dailyQuestions).toBe(3);
    });

    test.each<[string, AccessChange, string]>([
      ['the level admin', { level: 'admin' }, 'level member'],
      ['a block', { level: 'blocked' }, 'Only people can be blocked'],
      ['agents', { level: 'member', granted: ['agents'] }, 'A role cannot give this: Agents'],
      ['status', { level: 'member', granted: ['status', 'web'] }, 'A role cannot give this: Status'],
      ['knowledge', { level: 'member', granted: ['knowledge'] }, 'A role cannot give this: Knowledge'],
    ])('cannot be given %s', async (_, change, reason) => {
      await expect(save(role(HELPERS), change)).rejects.toThrow(reason);
      expect(await stored()).toEqual([]);
      expect(list.standing(actor(ALICE, HELPERS))).toBeUndefined();
    });

    test('cannot be @everyone', async () => {
      await expect(save(role(GUILD), { level: 'member' })).rejects.toThrow('@everyone');
      expect(await stored()).toEqual([]);
    });

    test('gives no more than that even when the database says so', async () => {
      await store(
        makeAccessEntry({ subjectKind: 'role', subjectId: HELPERS, guildId: GUILD, level: 'admin' }),
        makeAccessEntry({ subjectKind: 'role', subjectId: READERS, guildId: GUILD, level: 'blocked' }),
        makeAccessEntry({ subjectKind: 'role', subjectId: GUILD, guildId: GUILD, granted: ['agents'] }),
      );
      list = await open();

      expect(sorted(list.standing(actor(ALICE, HELPERS))?.permissions)).toEqual(sorted(MEMBER));
      expect(list.standing(actor(ALICE, HELPERS))?.level).toBe('member');
      expect(list.standing(actor(ALICE, READERS))).toBeUndefined();
      // Everyone in the server has the role @everyone.
      expect(list.standing(actor(ALICE))).toBeUndefined();
      expect(list.audience(GUILD, 'chat')).toEqual({ users: [OWNER], roles: [HELPERS], shutOut: [] });
      expect(list.audience(GUILD, 'agents').roles).toEqual([]);
    });
  });

  describe('a block', () => {
    test('beats every role', async () => {
      await save(role(HELPERS), { level: 'member' });
      await save(person(ALICE), { level: 'blocked' });

      expect(list.standing(actor(ALICE, HELPERS))).toBeUndefined();
      expect(list.can(actor(ALICE, HELPERS), 'chat')).toBe(false);
      expect(list.can(actor(BOB, HELPERS), 'chat')).toBe(true);
    });

    test('with an end is a time-out', async () => {
      await save(role(HELPERS), { level: 'member' });
      await save(person(ALICE), { level: 'blocked', expiresAt: NOW + 1000 });

      now = NOW + 999;
      expect(list.standing(actor(ALICE, HELPERS))).toBeUndefined();
      now = NOW + 1000;
      expect(list.can(actor(ALICE, HELPERS), 'chat')).toBe(true);
      expect(list.standing(actor(ALICE))).toBeUndefined();
    });
  });

  describe('an entry with an end', () => {
    test('counts as absent from that millisecond on, everywhere', async () => {
      await save(person(ALICE), { level: 'admin', expiresAt: NOW + 1000 });

      now = NOW + 999;
      expect(list.standing(actor(ALICE))).toMatchObject({ level: 'admin', expiresAt: NOW + 1000 });
      expect(list.audience(GUILD, 'status').users).toEqual([OWNER, ALICE]);
      now = NOW + 1000;
      expect(list.standing(actor(ALICE))).toBeUndefined();
      expect(list.list(OWNER)).toEqual([]);
      expect(list.audience(GUILD, 'chat')).toEqual({ users: [OWNER], roles: [], shutOut: [] });
      expect(await list.remove(OWNER, person(ALICE))).toBe(false);
    });

    test('has to end later than now', async () => {
      await expect(save(person(ALICE), { level: 'member', expiresAt: NOW })).rejects.toThrow('over already');
      expect(list.standing(actor(ALICE))).toBeUndefined();
    });
  });

  test('takes no daily limit below one question', async () => {
    await expect(save(person(ALICE), { level: 'member', dailyQuestions: 0 })).rejects.toThrow('at least 1 question');
    await save(person(ALICE), { level: 'member', dailyQuestions: 1 });
    expect(list.standing(actor(ALICE))?.dailyQuestions).toBe(1);
  });

  test('keeps what is the owner\'s alone from everyone else, whatever their entry says', async () => {
    list = await open({ ownersAlone: ['agents'] });
    await save(person(ALICE), { level: 'admin' });
    await save(person(BOB), { level: 'member', granted: ['agents'] });

    for (const id of [ALICE, BOB]) expect(list.can(actor(id), 'agents')).toBe(false);
    expect(list.can(actor(ALICE), 'status')).toBe(true);
    expect(list.can(actor(OWNER), 'agents')).toBe(true);
    expect(list.refusal(actor(ALICE), 'agents')).toBe('Only the owner of this bot may do that.');
    expect(list.audience(GUILD, 'agents').users).toEqual([OWNER]);
  });

  test('names the audience of a channel: people, the roles of that server, and who is shut out', async () => {
    await save(person(ALICE), { level: 'blocked' });
    await save(person(BOB), { level: 'admin' });
    await save(role(HELPERS), { level: 'member' });
    await save(role(READERS, OTHER_GUILD), { level: 'member' });

    expect(list.audience(GUILD, 'chat')).toEqual({ users: [OWNER, BOB], roles: [HELPERS], shutOut: [ALICE] });
    expect(list.audience(OTHER_GUILD, 'chat').roles).toEqual([READERS]);
    expect(list.audience(GUILD, 'status')).toEqual({ users: [OWNER, BOB], roles: [], shutOut: [ALICE] });
  });

  test('lists admins first and blocks last, each in the order they were made', async () => {
    const made: [AccessSubject, AccessChange][] = [
      [person('800000000000000011'), { level: 'blocked' }],
      [person('800000000000000012'), { level: 'member' }],
      [role(HELPERS), { level: 'member' }],
      [person('800000000000000013'), { level: 'admin' }],
    ];
    for (const [subject, change] of made) {
      now++;
      await save(subject, change);
    }

    expect(list.list(OWNER).map(({ subjectId }) => subjectId)).toEqual([
      '800000000000000013',
      '800000000000000012',
      HELPERS,
      '800000000000000011',
    ]);
  });

  test('is kept in the database, and gives an owner who is gone from the host nothing', async () => {
    const path = join(mkdtempSync(join(tmpdir(), 'access-')), 'bot.db');
    const first = await openDatabase(path);
    const change: AccessChange = { level: 'admin', withheld: ['agents'], dailyQuestions: 7, expiresAt: NOW + 5000 };
    await (await AccessList.open(first, OWNER, { now: () => now })).save(OWNER, person(ALICE), change);
    await first.close();

    const second = await openDatabase(path);
    const reopened = await AccessList.open(second, undefined, { now: () => now });
    expect(reopened.standing(actor(ALICE))).toMatchObject({ level: 'admin', dailyQuestions: 7, expiresAt: NOW + 5000 });
    expect(reopened.can(actor(ALICE), 'agents')).toBe(false);
    expect(reopened.levelOf(OWNER)).toBeUndefined();
    await expect(reopened.remove(OWNER, person(ALICE))).rejects.toThrow('Only the owner');
    await second.close();
  });

  test('says whether there was anyone to remove', async () => {
    await save(person(ALICE), { level: 'member' });

    expect(await list.remove(OWNER, person(ALICE))).toBe(true);
    expect(await list.remove(OWNER, person(ALICE))).toBe(false);
    expect(list.levelOf(ALICE)).toBeUndefined();
  });

  describe('a change', () => {
    test('takes the place of the whole earlier entry', async () => {
      await save(person(ALICE), { level: 'member', granted: ['status'], dailyQuestions: 3, expiresAt: NOW + 1000 });
      await save(person(ALICE), { level: 'member' });

      expect(list.standing(actor(ALICE))).toMatchObject({ dailyQuestions: null, expiresAt: null });
      expect(list.can(actor(ALICE), 'status')).toBe(false);
      expect(await stored()).toHaveLength(1);
    });

    test('counts at once, while the database is still busy with something else', async () => {
      await save(person(ALICE), { level: 'admin' });
      let release = (): void => undefined;
      const held = new Promise<void>((done) => {
        release = done;
      });
      const busy = database.run(() => held);

      const blocked = save(person(ALICE), { level: 'blocked' });
      const removed = save(person(BOB), { level: 'member' }).then(() => list.remove(OWNER, person(BOB)));
      expect(list.standing(actor(ALICE))).toBeUndefined();

      release();
      await Promise.all([busy, blocked, removed]);
      expect((await stored()).map(({ subjectId, level }) => [subjectId, level])).toEqual([[ALICE, 'blocked']]);
    });

    test('leaves the same in memory and in the database, in whatever order several of one person end', async () => {
      const changes = [
        save(person(ALICE), { level: 'member' }),
        list.remove(OWNER, person(ALICE)),
        save(person(ALICE), { level: 'admin' }),
        list.remove(OWNER, person(ALICE)),
      ];
      await Promise.all(changes);

      expect(list.standing(actor(ALICE))).toBeUndefined();
      expect(await stored()).toEqual([]);
    });

    test('that cannot be stored does not count, and is not recorded', async () => {
      const record = vi.fn(async (): Promise<void> => undefined);
      list = await open({ audit: { record } });
      await save(person(ALICE), { level: 'member' });
      record.mockClear();
      const run = vi.spyOn(database, 'run').mockRejectedValue(new Error('disk full'));

      await expect(save(person(ALICE), { level: 'admin' })).rejects.toThrow('disk full');
      await expect(save(person(BOB), { level: 'admin' })).rejects.toThrow('disk full');
      await expect(list.remove(OWNER, person(ALICE))).rejects.toThrow('disk full');
      await Promise.allSettled([save(person(ALICE), { level: 'admin' }), save(person(ALICE), { level: 'blocked' })]);
      run.mockRestore();

      expect(list.levelOf(ALICE)).toBe('member');
      expect(list.levelOf(BOB)).toBeUndefined();
      expect(record).not.toHaveBeenCalled();
    });

    test('that fails does not undo a later one, not even one that says the same', async () => {
      await save(person(ALICE), { level: 'admin' });
      vi.spyOn(database, 'run').mockRejectedValueOnce(new Error('disk full'));

      const removals = [list.remove(OWNER, person(ALICE)), list.remove(OWNER, person(ALICE))];

      expect((await Promise.allSettled(removals)).map(({ status }) => status)).toEqual(['rejected', 'fulfilled']);
      expect(list.standing(actor(ALICE))).toBeUndefined();
      expect(await stored()).toEqual([]);
    });
  });
});
