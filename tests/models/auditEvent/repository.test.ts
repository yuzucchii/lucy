import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { AuditEvent } from '../../../src/models/auditEvent/domain';
import { AuditEventDataError } from '../../../src/models/auditEvent/errors';
import { toAuditEvent } from '../../../src/models/auditEvent/mapper';
import {
  countAuditEvents,
  deleteAuditEventsBefore,
  findLatestAuditEvents,
  insertAuditEvent,
} from '../../../src/models/auditEvent/repository';
import { toNewAuditEventPrisma } from '../../../src/models/auditEvent/reverseMapper';
import { makeAuditEvent } from '../../factories/auditEvent';

const { id: _, ...EVENT } = makeAuditEvent();
const ROW = {
  at: 1_767_225_600_000n,
  actor_id: '800000000000000003',
  action: 'access-added',
  subject: '800000000000000001',
  detail: 'member',
};

describe('auditEvent repository', () => {
  let database: Database;

  const latest = async (limit: number): Promise<string[]> =>
    (await database.run((db: Prisma.TransactionClient) => findLatestAuditEvents(db, limit))).map(
      (event: AuditEvent) => event.subject,
    );

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      await insertAuditEvent(db, { ...EVENT, at: 20, subject: 'b' });
      await insertAuditEvent(db, { ...EVENT, at: 10, subject: 'a' });
      await insertAuditEvent(db, { ...EVENT, at: 20, subject: 'c' });
    });
  });
  afterEach(() => database.close());

  test('toAuditEvent reads a row and refuses an unknown action', () => {
    expect(toAuditEvent({ id: 1, ...ROW })).toEqual(makeAuditEvent());
    expect(() => toAuditEvent({ id: 1, ...ROW, action: 'flew' })).toThrow(AuditEventDataError);
  });

  test('toNewAuditEventPrisma gives the row without a number', () => {
    expect(toNewAuditEventPrisma(EVENT)).toEqual(ROW);
  });

  test('insertAuditEvent gives the event back with its number', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => insertAuditEvent(db, EVENT))).toEqual(
      makeAuditEvent({ id: 4 }),
    );
  });

  test('findLatestAuditEvents returns the newest first, up to the limit', async () => {
    expect(await latest(10)).toEqual(['c', 'b', 'a']);
    expect(await latest(2)).toEqual(['c', 'b']);
  });

  test('deleteAuditEventsBefore keeps an event of exactly that time', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => deleteAuditEventsBefore(db, 20))).toBe(1);
    expect(await latest(10)).toEqual(['c', 'b']);
  });

  test('countAuditEvents counts the events', async () => {
    expect(await database.run(countAuditEvents)).toBe(3);
  });
});
