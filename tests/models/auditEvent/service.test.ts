import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { AUDIT_ACTIONS } from '../../../src/models/auditEvent/domain';
import { AuditEventValidationError } from '../../../src/models/auditEvent/errors';
import {
  addAuditEvent,
  getAuditEventCount,
  getLatestAuditEvents,
  removeAuditEventsBefore,
} from '../../../src/models/auditEvent/service';
import { makeAuditEvent } from '../../factories/auditEvent';

const { id: _, ...EVENT } = makeAuditEvent();

describe('auditEvent service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => addAuditEvent(db, EVENT));
  });
  afterEach(() => database.close());

  test('addAuditEvent records every action', async () => {
    for (const action of AUDIT_ACTIONS) {
      const added = await database.run((db: Prisma.TransactionClient) => addAuditEvent(db, { ...EVENT, action }));
      expect(added).toMatchObject({ ...EVENT, action });
    }
    expect(await database.run(getAuditEventCount)).toBe(1 + AUDIT_ACTIONS.length);
  });

  test('addAuditEvent refuses bad input', async () => {
    for (const bad of [{ actorId: 'alice' }, { at: 1.5 }]) {
      await expect(
        database.run((db: Prisma.TransactionClient) => addAuditEvent(db, { ...EVENT, ...bad })),
      ).rejects.toThrow(AuditEventValidationError);
    }
    expect(await database.run(getAuditEventCount)).toBe(1);
  });

  test('getLatestAuditEvents validates the limit', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => getLatestAuditEvents(db, { limit: 5 }))).toEqual([
      makeAuditEvent(),
    ]);
    await expect(
      database.run((db: Prisma.TransactionClient) => getLatestAuditEvents(db, { limit: 0 })),
    ).rejects.toThrow(AuditEventValidationError);
  });

  test('removeAuditEventsBefore says how many it removed', async () => {
    const remove = (at: number): Promise<number> =>
      database.run((db: Prisma.TransactionClient) => removeAuditEventsBefore(db, { at }));
    expect(await remove(EVENT.at)).toBe(0);
    expect(await remove(EVENT.at + 1)).toBe(1);
    await expect(remove(0.5)).rejects.toThrow(AuditEventValidationError);
  });

  test('getAuditEventCount counts the events', async () => {
    expect(await database.run(getAuditEventCount)).toBe(1);
  });
});
