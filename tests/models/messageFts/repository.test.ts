import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { MessageMatchFilter } from '../../../src/models/messageFts/dto';
import { toMessageFts } from '../../../src/models/messageFts/mapper';
import {
  countMessageFts,
  countMessageFtsMatches,
  findMessageFtsByRowid,
  loadMessageFtsMessage,
  matchMessageIds,
} from '../../../src/models/messageFts/repository';
import { toMessageFtsPrisma } from '../../../src/models/messageFts/reverseMapper';
import { makeMessageFts } from '../../factories/messageFts';

/** A row of `messages` in server 100, channel 200, unless told otherwise. */
function messageRow(id: bigint, searchText: string, channelId: string = '200', guildId: string = '100') {
  return {
    id,
    guild_id: guildId,
    channel_id: channelId,
    author_id: '300',
    author_name: 'Ada',
    content: searchText,
    attachments: '[]',
    extra_text: '',
    search_text: searchText,
    created_at: 1_000n,
    bot_exchange: 0,
  };
}

describe('messageFts repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      await db.messages.create({ data: messageRow(1234567890123456789n, 'the old lighthouse') });
      await db.messages.create({ data: messageRow(1234567890123456790n, 'a lighthouse keeper') });
      await db.messages.create({ data: messageRow(3n, 'lighthouse elsewhere', '201') });
      await db.messages.create({ data: messageRow(4n, 'lighthouse abroad', '200', '101') });
    });
  });
  afterEach(() => database.close());

  test('toMessageFts maps a row without losing precision', () => {
    const row = { rowid: 1234567890123456789n, search_text: 'the old lighthouse', scope: 'g100 c200' };
    expect(toMessageFts(row)).toEqual(makeMessageFts());
  });

  test('toMessageFtsPrisma maps back', () => {
    expect(toMessageFtsPrisma(makeMessageFts())).toEqual({
      rowid: 1234567890123456789n,
      search_text: 'the old lighthouse',
      scope: 'g100 c200',
    });
  });

  test('matchMessageIds keeps to the server and channels, newest first, up to the limit', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => matchMessageIds(db, 'lighthouse', '100', ['200'], 10));
    expect(found).toEqual(['1234567890123456790', '1234567890123456789']);
    expect(await database.run((db: Prisma.TransactionClient) => matchMessageIds(db, 'lighthouse', '100', ['200', '201'], 10))).toHaveLength(3);
    expect(await database.run((db: Prisma.TransactionClient) => matchMessageIds(db, 'lighthouse', '100', ['200'], 1))).toEqual([
      '1234567890123456790',
    ]);
    expect(await database.run((db: Prisma.TransactionClient) => matchMessageIds(db, 'lighthouse', '100', [], 10))).toEqual([]);
  });

  test('matchMessageIds keeps to the authors and the stretch of ids, before the limit counts', async () => {
    await database.run((db: Prisma.TransactionClient) =>
      db.messages.create({ data: { ...messageRow(2n, 'lighthouse of old'), author_id: '301' } }),
    );
    const match = (filter: MessageMatchFilter, limit: number = 1): Promise<string[]> =>
      database.run((db: Prisma.TransactionClient) =>
        matchMessageIds(db, 'lighthouse', '100', ['200', '201'], limit, filter),
      );
    expect(await match({ authorIds: ['301'] })).toEqual(['2']);
    expect(await match({ authorIds: ['301', '300'] }, 2)).toEqual(['1234567890123456790', '1234567890123456789']);
    expect(await match({ authorIds: [] })).toEqual([]);
    expect(await match({ beforeId: '3' })).toEqual(['2']);
    expect(await match({ beforeId: '1234567890123456790' })).toEqual(['1234567890123456789']);
    expect(await match({ afterId: '3' }, 9)).toEqual(['1234567890123456790', '1234567890123456789']);
    expect(await match({ afterId: '2', beforeId: '1234567890123456789' }, 9)).toEqual(['3']);
    expect(await match({ authorIds: ['301'], afterId: '2' })).toEqual([]);
  });

  test('countMessageFtsMatches counts up to the cap', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => countMessageFtsMatches(db, 'lighthouse', 100))).toBe(4);
    expect(await database.run((db: Prisma.TransactionClient) => countMessageFtsMatches(db, 'lighthouse', 2))).toBe(2);
    expect(await database.run((db: Prisma.TransactionClient) => countMessageFtsMatches(db, 'nothing', 2))).toBe(0);
  });

  test('findMessageFtsByRowid reads an entry, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsByRowid(db, '1234567890123456789'))).toEqual(makeMessageFts());
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsByRowid(db, '99'))).toBeUndefined();
  });

  test('countMessageFts counts the entries', async () => {
    expect(await database.run(countMessageFts)).toBe(4);
  });

  test('loadMessageFtsMessage adds the message, if there is one', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => loadMessageFtsMessage(db, makeMessageFts()));
    expect(loaded.message.value).toMatchObject({ id: '1234567890123456789', content: 'the old lighthouse' });
    const orphan = await database.run((db: Prisma.TransactionClient) => loadMessageFtsMessage(db, makeMessageFts({ rowid: '99' })));
    expect(orphan.message).toEqual({ loaded: true, value: undefined });
  });
});
