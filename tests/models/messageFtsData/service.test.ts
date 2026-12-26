import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { MessageFtsDataNotFoundError, MessageFtsDataValidationError } from '../../../src/models/messageFtsData/errors';
import {
  getMessageFtsData,
  getMessageFtsDataCount,
  getMessageFtsDataWithIndexEntry,
  listMessageFtsDatas,
  requireMessageFtsData,
} from '../../../src/models/messageFtsData/service';
import { makeMessageFtsData } from '../../factories/messageFtsData';
import { makeMessageFtsIdx } from '../../factories/messageFtsIdx';

describe('messageFtsData service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    // A trigger indexes the message.
    await database.run((db: Prisma.TransactionClient) =>
      db.messages.create({
        data: {
          id: 1_234_567_890_123_456_789n,
          guild_id: 'g',
          channel_id: 'c',
          author_id: 'a',
          author_name: 'n',
          content: 'hello world',
          attachments: '[]',
          extra_text: '',
          search_text: 'hello world',
          created_at: 1n,
          edited_at: null,
          bot_exchange: 0,
        },
      }),
    );
  });
  afterEach(() => database.close());

  test('getMessageFtsData reads a block, or nothing, and refuses a negative id', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => getMessageFtsData(db, { id: 1n }))).toEqual(makeMessageFtsData());
    expect(await database.run((db: Prisma.TransactionClient) => getMessageFtsData(db, { id: 99n }))).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getMessageFtsData(db, { id: -1n }))).rejects.toThrow(MessageFtsDataValidationError);
  });

  test('requireMessageFtsData fails for a missing id', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => requireMessageFtsData(db, { id: 1n }))).toEqual(makeMessageFtsData());
    await expect(database.run((db: Prisma.TransactionClient) => requireMessageFtsData(db, { id: 99n }))).rejects.toThrow(
      MessageFtsDataNotFoundError,
    );
    await expect(database.run((db: Prisma.TransactionClient) => requireMessageFtsData(db, { id: 0n }))).rejects.toThrow(
      MessageFtsDataValidationError,
    );
  });

  test('listMessageFtsDatas validates the limit', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => listMessageFtsDatas(db, { limit: 1 }))).toEqual([makeMessageFtsData()]);
    await expect(database.run((db: Prisma.TransactionClient) => listMessageFtsDatas(db, { limit: 0 }))).rejects.toThrow(
      MessageFtsDataValidationError,
    );
  });

  test('getMessageFtsDataWithIndexEntry loads the entry of a page, or nothing without a block', async () => {
    // The first page of the first segment.
    const loaded = await database.run((db: Prisma.TransactionClient) =>
      getMessageFtsDataWithIndexEntry(db, { id: 137_438_953_473n }),
    );
    expect(loaded?.indexEntry).toEqual({ loaded: true, value: makeMessageFtsIdx() });
    expect(
      await database.run((db: Prisma.TransactionClient) => getMessageFtsDataWithIndexEntry(db, { id: 99n })),
    ).toBeUndefined();
    await expect(
      database.run((db: Prisma.TransactionClient) => getMessageFtsDataWithIndexEntry(db, { id: -1n })),
    ).rejects.toThrow(MessageFtsDataValidationError);
  });

  test('getMessageFtsDataCount counts the blocks', async () => {
    expect(await database.run(getMessageFtsDataCount)).toBe(3);
  });
});
