import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { MessageMatchFilter } from '../../../src/models/messageFts/dto';
import { MessageFtsNotFoundError, MessageFtsValidationError } from '../../../src/models/messageFts/errors';
import {
  countMessageMatches,
  getMessageFtsCount,
  getMessageFtsWithMessage,
  requireMessageFts,
  searchMessageIds,
} from '../../../src/models/messageFts/service';
import { makeMessageFts } from '../../factories/messageFts';

describe('messageFts service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) =>
      db.messages.create({
        data: {
          id: 1234567890123456789n,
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

  test('searchMessageIds finds messages and validates the input', async () => {
    const input = { match: 'lighthouse', guildId: '100', channelIds: ['200'], limit: 5 };
    expect(await database.run((db: Prisma.TransactionClient) => searchMessageIds(db, input))).toEqual(['1234567890123456789']);
    await expect(database.run((db: Prisma.TransactionClient) => searchMessageIds(db, { ...input, limit: 0 }))).rejects.toThrow(
      MessageFtsValidationError,
    );
    await expect(database.run((db: Prisma.TransactionClient) => searchMessageIds(db, { ...input, channelIds: [''] }))).rejects.toThrow(
      MessageFtsValidationError,
    );
  });

  test('searchMessageIds passes the filters on and validates them', async () => {
    const search = (filter: MessageMatchFilter): Promise<string[]> =>
      database.run((db: Prisma.TransactionClient) =>
        searchMessageIds(db, { match: 'lighthouse', guildId: '100', channelIds: ['200'], limit: 5, ...filter }),
      );
    expect(await search({ authorIds: ['300'], afterId: '1', beforeId: '1234567890123456790' })).toHaveLength(1);
    expect(await search({ authorIds: ['301'] })).toEqual([]);
    expect(await search({ afterId: '1234567890123456789' })).toEqual([]);
    expect(await search({ beforeId: '1234567890123456789' })).toEqual([]);
    for (const bad of [{ authorIds: [''] }, { afterId: 'x' }, { beforeId: '-1' }]) {
      await expect(search(bad)).rejects.toThrow(MessageFtsValidationError);
    }
  });

  test('countMessageMatches counts and validates the cap', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => countMessageMatches(db, { match: 'lighthouse', cap: 5 }))).toBe(1);
    await expect(database.run((db: Prisma.TransactionClient) => countMessageMatches(db, { match: 'lighthouse', cap: 0 }))).rejects.toThrow(
      MessageFtsValidationError,
    );
  });

  test('requireMessageFts fails for a missing or impossible rowid', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => requireMessageFts(db, { rowid: '1234567890123456789' }));
    expect(found).toEqual(makeMessageFts());
    await expect(database.run((db: Prisma.TransactionClient) => requireMessageFts(db, { rowid: '1' }))).rejects.toThrow(MessageFtsNotFoundError);
    for (const rowid of ['abc', '9223372036854775808', '12345678901234567890']) {
      await expect(database.run((db: Prisma.TransactionClient) => requireMessageFts(db, { rowid }))).rejects.toThrow(MessageFtsValidationError);
    }
  });

  test('getMessageFtsWithMessage loads the message, or gives nothing', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => getMessageFtsWithMessage(db, { rowid: '1234567890123456789' }));
    expect(found?.message.value?.content).toBe('the old lighthouse');
    expect(await database.run((db: Prisma.TransactionClient) => getMessageFtsWithMessage(db, { rowid: '1' }))).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getMessageFtsWithMessage(db, { rowid: '-1' }))).rejects.toThrow(
      MessageFtsValidationError,
    );
  });

  test('getMessageFtsCount counts the entries', async () => {
    expect(await database.run(getMessageFtsCount)).toBe(1);
  });
});
