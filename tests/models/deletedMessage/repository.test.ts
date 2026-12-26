import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { toDeletedMessage } from '../../../src/models/deletedMessage/mapper';
import {
  addDeletedMessages,
  countDeletedMessages,
  findDeletedMessageById,
  findDeletedMessageIds,
  loadDeletedMessageMessage,
} from '../../../src/models/deletedMessage/repository';
import { toDeletedMessagePrisma } from '../../../src/models/deletedMessage/reverseMapper';
import { toMessagePrisma } from '../../../src/models/message/reverseMapper';
import { makeMessage } from '../../factories/message';
import { makeDeletedMessage } from '../../factories/deletedMessage';

const FIRST = makeDeletedMessage();
const SECOND = makeDeletedMessage({ id: '1100000000000000002' });
const MISSING = '1100000000000000009';

describe('deletedMessage repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => addDeletedMessages(db, [SECOND, FIRST]));
  });
  afterEach(() => database.close());

  test('toDeletedMessage reads a row', () => {
    expect(toDeletedMessage({ id: 1_100_000_000_000_000_001n })).toEqual(FIRST);
  });

  test('toDeletedMessagePrisma gives the row', () => {
    expect(toDeletedMessagePrisma(FIRST)).toEqual({ id: 1_100_000_000_000_000_001n });
  });

  test('findDeletedMessageById reads a deletion exactly, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findDeletedMessageById(db, FIRST.id))).toEqual(FIRST);
    expect(await database.run((db: Prisma.TransactionClient) => findDeletedMessageById(db, MISSING))).toBeUndefined();
  });

  test('findDeletedMessageIds returns which were deleted', async () => {
    const found = await database.run((db: Prisma.TransactionClient) =>
      findDeletedMessageIds(db, [SECOND.id, MISSING, FIRST.id]),
    );
    expect(found).toEqual([FIRST.id, SECOND.id]);
  });

  test('addDeletedMessages skips known ones and repeats', async () => {
    const third = makeDeletedMessage({ id: '9223372036854775807' });
    expect(await database.run((db: Prisma.TransactionClient) => addDeletedMessages(db, [FIRST, third, third]))).toBe(1);
    expect(await database.run((db: Prisma.TransactionClient) => findDeletedMessageById(db, third.id))).toEqual(third);
    expect(await database.run((db: Prisma.TransactionClient) => addDeletedMessages(db, []))).toBe(0);
  });

  test('loadDeletedMessageMessage adds the stored message, which normally does not exist', async () => {
    const without = await database.run((db: Prisma.TransactionClient) => loadDeletedMessageMessage(db, FIRST));
    expect(without.message).toEqual({ loaded: true, value: undefined });

    const message = makeMessage({ id: FIRST.id });
    await database.run((db: Prisma.TransactionClient) => db.messages.create({ data: toMessagePrisma(message) }));
    const loaded = await database.run((db: Prisma.TransactionClient) => loadDeletedMessageMessage(db, FIRST));
    expect(loaded.message).toEqual({ loaded: true, value: message });
  });

  test('countDeletedMessages counts the deletions', async () => {
    expect(await database.run(countDeletedMessages)).toBe(2);
  });
});
