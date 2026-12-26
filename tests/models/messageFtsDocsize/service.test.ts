import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import {
  MessageFtsDocsizeNotFoundError,
  MessageFtsDocsizeValidationError,
} from '../../../src/models/messageFtsDocsize/errors';
import {
  getMessageFtsDocsize,
  getMessageFtsDocsizeCount,
  getMessageFtsDocsizeWithMessage,
  listMessageFtsDocsizes,
  requireMessageFtsDocsize,
} from '../../../src/models/messageFtsDocsize/service';
import { makeMessageFtsDocsize } from '../../factories/messageFtsDocsize';

const id = '1234567890123456789';

describe('messageFtsDocsize service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) =>
      db.messages.create({
        data: {
          id: BigInt(id),
          guild_id: '100',
          channel_id: '200',
          author_id: '300',
          author_name: 'Ada',
          content: 'the old lighthouse',
          attachments: '[]',
          extra_text: '',
          search_text: 'the old lighthouse',
          created_at: 1_000n,
          bot_exchange: 0,
        },
      }),
    );
  });
  afterEach(() => database.close());

  test('getMessageFtsDocsize reads an entry, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => getMessageFtsDocsize(db, { id }))).toEqual(makeMessageFtsDocsize());
    expect(await database.run((db: Prisma.TransactionClient) => getMessageFtsDocsize(db, { id: '1' }))).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getMessageFtsDocsize(db, { id: 'x' }))).rejects.toThrow(
      MessageFtsDocsizeValidationError,
    );
  });

  test('requireMessageFtsDocsize fails for a missing id', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => requireMessageFtsDocsize(db, { id }))).toEqual(makeMessageFtsDocsize());
    await expect(database.run((db: Prisma.TransactionClient) => requireMessageFtsDocsize(db, { id: '1' }))).rejects.toThrow(
      MessageFtsDocsizeNotFoundError,
    );
    await expect(database.run((db: Prisma.TransactionClient) => requireMessageFtsDocsize(db, { id: '9223372036854775808' }))).rejects.toThrow(
      MessageFtsDocsizeValidationError,
    );
  });

  test('listMessageFtsDocsizes validates the limit', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => listMessageFtsDocsizes(db, { limit: 5 }))).toEqual([makeMessageFtsDocsize()]);
    await expect(database.run((db: Prisma.TransactionClient) => listMessageFtsDocsizes(db, { limit: 0 }))).rejects.toThrow(
      MessageFtsDocsizeValidationError,
    );
  });

  test('getMessageFtsDocsizeWithMessage loads the message, or gives nothing', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => getMessageFtsDocsizeWithMessage(db, { id }));
    expect(found?.message.value?.content).toBe('the old lighthouse');
    expect(await database.run((db: Prisma.TransactionClient) => getMessageFtsDocsizeWithMessage(db, { id: '1' }))).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getMessageFtsDocsizeWithMessage(db, { id: '' }))).rejects.toThrow(
      MessageFtsDocsizeValidationError,
    );
  });

  test('getMessageFtsDocsizeCount counts the entries', async () => {
    expect(await database.run(getMessageFtsDocsizeCount)).toBe(1);
  });
});
