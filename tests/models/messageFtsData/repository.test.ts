import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { MessageFtsData } from '../../../src/models/messageFtsData/domain';
import { toMessageFtsData } from '../../../src/models/messageFtsData/mapper';
import {
  countMessageFtsDatas,
  findMessageFtsDataById,
  findMessageFtsDatas,
  loadMessageFtsDataIndexEntry,
} from '../../../src/models/messageFtsData/repository';
import { toMessageFtsDataPrisma } from '../../../src/models/messageFtsData/reverseMapper';
import { makeMessageFtsData } from '../../factories/messageFtsData';
import { makeMessageFtsIdx } from '../../factories/messageFtsIdx';

/** The first page of the first segment. */
const FIRST_PAGE = 137_438_953_473n;

describe('messageFtsData repository', () => {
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

  test('findMessageFtsDataById reads a block, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsDataById(db, 1n))).toEqual(makeMessageFtsData());
    const page = await database.run((db: Prisma.TransactionClient) => findMessageFtsDataById(db, FIRST_PAGE));
    expect(page?.id).toBe(FIRST_PAGE);
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsDataById(db, 99n))).toBeUndefined();
  });

  test('findMessageFtsDatas reads by ascending id, up to the limit', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => findMessageFtsDatas(db, 10));
    expect(found.map((data: MessageFtsData) => data.id)).toEqual([1n, 10n, FIRST_PAGE]);
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsDatas(db, 1))).toEqual([makeMessageFtsData()]);
  });

  test('loadMessageFtsDataIndexEntry adds the entry of a page; other blocks have none', async () => {
    const page = makeMessageFtsData({ id: FIRST_PAGE });
    const loaded = await database.run((db: Prisma.TransactionClient) => loadMessageFtsDataIndexEntry(db, page));
    expect(loaded.indexEntry).toEqual({ loaded: true, value: makeMessageFtsIdx() });
    // The averages and the structure of the index.
    for (const id of [1n, 10n]) {
      const without = await database.run((db: Prisma.TransactionClient) =>
        loadMessageFtsDataIndexEntry(db, makeMessageFtsData({ id })),
      );
      expect(without.indexEntry).toEqual({ loaded: true, value: undefined });
    }
  });

  test('countMessageFtsDatas counts the blocks', async () => {
    expect(await database.run(countMessageFtsDatas)).toBe(3);
  });

  test('toMessageFtsData and toMessageFtsDataPrisma are inverses', () => {
    const row = { id: 1n, block: new Uint8Array([1, 2, 2]) };
    expect(toMessageFtsData(row)).toEqual(makeMessageFtsData());
    expect(toMessageFtsDataPrisma(makeMessageFtsData())).toEqual(row);
    expect(toMessageFtsData({ id: 1n, block: null })).toEqual(makeMessageFtsData({ block: null }));
    expect(toMessageFtsDataPrisma(makeMessageFtsData({ block: null }))).toEqual({ id: 1n, block: null });
  });
});
