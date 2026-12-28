import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { AccessEntryDataError } from '../../../src/models/accessEntry/errors';
import { toAccessEntry } from '../../../src/models/accessEntry/mapper';
import {
  countAccessEntries,
  deleteAccessEntryBySubject,
  findAccessEntries,
  upsertAccessEntry,
} from '../../../src/models/accessEntry/repository';
import { toAccessEntryPrisma } from '../../../src/models/accessEntry/reverseMapper';
import { makeAccessEntry } from '../../factories/accessEntry';

const ALICE = makeAccessEntry();
/** A role whose id is that of a person: the two are different subjects. */
const ROLE = makeAccessEntry({ subjectKind: 'role', guildId: '900000000000000001', level: 'admin' });
const EARLY = makeAccessEntry({ subjectId: '800000000000000003', level: 'blocked', addedAt: 1 });
const FULL = makeAccessEntry({
  granted: ['knowledge', 'status'],
  withheld: ['web'],
  dailyQuestions: 20,
  expiresAt: 1_767_312_000_000,
  addedBy: '800000000000000009',
});
const FULL_ROW = {
  subject_kind: 'user',
  subject_id: '800000000000000001',
  guild_id: null,
  level: 'member',
  granted: '["knowledge","status"]',
  withheld: '["web"]',
  daily_questions: 20,
  expires_at: 1_767_312_000_000n,
  added_by: '800000000000000009',
  added_at: 1_767_225_600_000n,
};

describe('accessEntry repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      for (const entry of [ALICE, ROLE, EARLY]) await upsertAccessEntry(db, entry);
    });
  });
  afterEach(() => database.close());

  test('toAccessEntry reads a row', () => {
    expect(toAccessEntry(FULL_ROW)).toEqual(FULL);
    expect(toAccessEntry({ ...FULL_ROW, expires_at: null, daily_questions: null })).toMatchObject({
      expiresAt: null,
      dailyQuestions: null,
    });
  });

  test('toAccessEntry drops permissions it does not know, so that they allow nothing', () => {
    const row = { ...FULL_ROW, granted: '["fly","status",7,null]', withheld: '["shell"]' };
    expect(toAccessEntry(row)).toMatchObject({ granted: ['status'], withheld: [] });
  });

  test('toAccessEntry refuses a row it cannot read', () => {
    for (const change of [
      { level: 'owner' },
      { subject_kind: 'channel' },
      { granted: 'not json' },
      { granted: '{"chat":true}' },
      { withheld: '"web"' },
    ]) {
      expect(() => toAccessEntry({ ...FULL_ROW, ...change })).toThrow(AccessEntryDataError);
    }
  });

  test('toAccessEntryPrisma gives the row', () => {
    expect(toAccessEntryPrisma(FULL)).toEqual(FULL_ROW);
  });

  test('upsertAccessEntry replaces everything stored for the same subject, and only that', async () => {
    await database.run((db: Prisma.TransactionClient) => upsertAccessEntry(db, FULL));
    expect(await database.run(findAccessEntries)).toEqual([EARLY, ROLE, FULL]);
    await database.run((db: Prisma.TransactionClient) => upsertAccessEntry(db, ALICE));
    expect(await database.run(findAccessEntries)).toEqual([EARLY, ROLE, ALICE]);
  });

  test('deleteAccessEntryBySubject says how many it removed, and takes a role for another subject', async () => {
    const remove = (): Promise<number> =>
      database.run((db: Prisma.TransactionClient) => deleteAccessEntryBySubject(db, 'user', ALICE.subjectId));
    expect(await remove()).toBe(1);
    expect(await remove()).toBe(0);
    expect(await database.run(findAccessEntries)).toEqual([EARLY, ROLE]);
  });

  test('findAccessEntries orders by the time added, then by kind and id', async () => {
    expect(await database.run(findAccessEntries)).toEqual([EARLY, ROLE, ALICE]);
  });

  test('countAccessEntries counts the entries', async () => {
    expect(await database.run(countAccessEntries)).toBe(3);
  });
});
