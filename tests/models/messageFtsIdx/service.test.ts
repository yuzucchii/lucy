import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { MessageFtsIdxNotFoundError, MessageFtsIdxValidationError } from '../../../src/models/messageFtsIdx/errors';
import {
  getMessageFtsIdx,
  getMessageFtsIdxCount,
  getMessageFtsIdxWithPage,
  listMessageFtsIdxs,
  requireMessageFtsIdx,
} from '../../../src/models/messageFtsIdx/service';
import { makeMessageFtsIdx } from '../../factories/messageFtsIdx';

const FIRST = { segid: 1, term: new Uint8Array() };
const MISSING = { segid: 99, term: new Uint8Array() };

describe('messageFtsIdx service', () => {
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

  test('getMessageFtsIdx reads an entry, or nothing, and refuses a segment of zero', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => getMessageFtsIdx(db, FIRST))).toEqual(makeMessageFtsIdx());
    expect(await database.run((db: Prisma.TransactionClient) => getMessageFtsIdx(db, MISSING))).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getMessageFtsIdx(db, { ...FIRST, segid: 0 }))).rejects.toThrow(
      MessageFtsIdxValidationError,
    );
  });

  test('requireMessageFtsIdx fails for a missing key', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => requireMessageFtsIdx(db, FIRST))).toEqual(makeMessageFtsIdx());
    await expect(database.run((db: Prisma.TransactionClient) => requireMessageFtsIdx(db, MISSING))).rejects.toThrow(MessageFtsIdxNotFoundError);
    await expect(database.run((db: Prisma.TransactionClient) => requireMessageFtsIdx(db, { ...FIRST, segid: 1.5 }))).rejects.toThrow(
      MessageFtsIdxValidationError,
    );
  });

  test('listMessageFtsIdxs validates the limit', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => listMessageFtsIdxs(db, { limit: 5 }))).toEqual([makeMessageFtsIdx()]);
    await expect(database.run((db: Prisma.TransactionClient) => listMessageFtsIdxs(db, { limit: 0 }))).rejects.toThrow(
      MessageFtsIdxValidationError,
    );
  });

  test('getMessageFtsIdxWithPage loads the page of an entry, or nothing without an entry', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => getMessageFtsIdxWithPage(db, FIRST));
    // The first page of the first segment.
    expect(loaded?.page.value?.id).toBe(137_438_953_473n);
    expect(
      await database.run((db: Prisma.TransactionClient) => getMessageFtsIdxWithPage(db, MISSING)),
    ).toBeUndefined();
    await expect(
      database.run((db: Prisma.TransactionClient) => getMessageFtsIdxWithPage(db, { ...FIRST, segid: 0 })),
    ).rejects.toThrow(MessageFtsIdxValidationError);
  });

  test('getMessageFtsIdxCount counts the entries', async () => {
    expect(await database.run(getMessageFtsIdxCount)).toBe(1);
  });
});
