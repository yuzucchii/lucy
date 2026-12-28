import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { AccessEntry } from '../../../src/models/accessEntry/domain';
import { AccessEntryValidationError } from '../../../src/models/accessEntry/errors';
import {
  getAccessEntries,
  getAccessEntryCount,
  removeAccessEntry,
  saveAccessEntry,
} from '../../../src/models/accessEntry/service';
import { makeAccessEntry } from '../../factories/accessEntry';

const ALICE = makeAccessEntry();

describe('accessEntry service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => saveAccessEntry(db, ALICE));
  });
  afterEach(() => database.close());

  test('saveAccessEntry inserts or replaces', async () => {
    const changed = makeAccessEntry({ level: 'admin', withheld: ['agents'], dailyQuestions: 0 });
    expect(await database.run((db: Prisma.TransactionClient) => saveAccessEntry(db, changed))).toEqual(changed);
    expect(await database.run(getAccessEntries)).toEqual([changed]);
  });

  test.each<Partial<AccessEntry>>([
    { subjectId: '' },
    { subjectId: 'alice' },
    { subjectId: '1'.repeat(21) },
    { addedAt: 1.5 },
    { dailyQuestions: -1 },
    { addedBy: 'owner' },
    { guildId: '900000000000000001' },
    { subjectKind: 'role' },
  ])('saveAccessEntry refuses %o and stores nothing', async (bad) => {
    await expect(
      database.run((db: Prisma.TransactionClient) => saveAccessEntry(db, makeAccessEntry(bad))),
    ).rejects.toThrow(AccessEntryValidationError);
    expect(await database.run(getAccessEntries)).toEqual([ALICE]);
  });

  test('removeAccessEntry says whether there was one', async () => {
    const { subjectKind, subjectId } = ALICE;
    const remove = (id: string): Promise<boolean> =>
      database.run((db: Prisma.TransactionClient) => removeAccessEntry(db, { subjectKind, subjectId: id }));
    expect(await remove(subjectId)).toBe(true);
    expect(await remove(subjectId)).toBe(false);
    await expect(remove('alice')).rejects.toThrow(AccessEntryValidationError);
  });

  test('getAccessEntries lists the entries, oldest first', async () => {
    const early = makeAccessEntry({ subjectId: '800000000000000002', addedAt: 1 });
    await database.run((db: Prisma.TransactionClient) => saveAccessEntry(db, early));
    expect(await database.run(getAccessEntries)).toEqual([early, ALICE]);
  });

  test('getAccessEntryCount counts the entries', async () => {
    expect(await database.run(getAccessEntryCount)).toBe(1);
  });
});
