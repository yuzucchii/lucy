import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { DeletedMessageNotFoundError, DeletedMessageValidationError } from '../../../src/models/deletedMessage/errors';
import {
  getDeletedMessageCount,
  getDeletedMessageIds,
  getDeletedMessageWithMessage,
  isMessageDeleted,
  rememberDeletedMessages,
  requireDeletedMessage,
} from '../../../src/models/deletedMessage/service';
import { makeDeletedMessage } from '../../factories/deletedMessage';

const { id } = makeDeletedMessage();
const MISSING = '1100000000000000009';

describe('deletedMessage service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => rememberDeletedMessages(db, { ids: [id] }));
  });
  afterEach(() => database.close());

  test('rememberDeletedMessages counts the new ones and refuses a bad id', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => rememberDeletedMessages(db, { ids: [id, MISSING] })),
    ).toBe(1);
    await expect(
      database.run((db: Prisma.TransactionClient) => rememberDeletedMessages(db, { ids: ['x'] })),
    ).rejects.toThrow(DeletedMessageValidationError);
  });

  test('getDeletedMessageIds returns which were deleted', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => getDeletedMessageIds(db, { ids: [MISSING, id] })),
    ).toEqual([id]);
    await expect(
      database.run((db: Prisma.TransactionClient) => getDeletedMessageIds(db, { ids: [''] })),
    ).rejects.toThrow(DeletedMessageValidationError);
  });

  test('isMessageDeleted says whether it was', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => isMessageDeleted(db, { id }))).toBe(true);
    expect(await database.run((db: Prisma.TransactionClient) => isMessageDeleted(db, { id: MISSING }))).toBe(false);
    await expect(database.run((db: Prisma.TransactionClient) => isMessageDeleted(db, { id: '-1' }))).rejects.toThrow(
      DeletedMessageValidationError,
    );
  });

  test('requireDeletedMessage fails for a message that was not deleted', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => requireDeletedMessage(db, { id }))).toEqual(
      makeDeletedMessage(),
    );
    await expect(
      database.run((db: Prisma.TransactionClient) => requireDeletedMessage(db, { id: MISSING })),
    ).rejects.toThrow(DeletedMessageNotFoundError);
    await expect(
      database.run((db: Prisma.TransactionClient) => requireDeletedMessage(db, { id: '9223372036854775808' })),
    ).rejects.toThrow(DeletedMessageValidationError);
  });

  test('getDeletedMessageWithMessage loads the message of a recorded deletion', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => getDeletedMessageWithMessage(db, { id }));
    expect(loaded?.message).toEqual({ loaded: true, value: undefined });
    expect(
      await database.run((db: Prisma.TransactionClient) => getDeletedMessageWithMessage(db, { id: MISSING })),
    ).toBeUndefined();
    await expect(
      database.run((db: Prisma.TransactionClient) => getDeletedMessageWithMessage(db, { id: 'x' })),
    ).rejects.toThrow(DeletedMessageValidationError);
  });

  test('getDeletedMessageCount counts the deletions', async () => {
    expect(await database.run(getDeletedMessageCount)).toBe(1);
  });
});
