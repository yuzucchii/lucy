import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { MessageFtsDocsize } from '../../../src/models/messageFtsDocsize/domain';
import { toMessageFtsDocsize } from '../../../src/models/messageFtsDocsize/mapper';
import {
  countMessageFtsDocsizes,
  findMessageFtsDocsizeById,
  findMessageFtsDocsizes,
  loadMessageFtsDocsizeMessage,
} from '../../../src/models/messageFtsDocsize/repository';
import { toMessageFtsDocsizePrisma } from '../../../src/models/messageFtsDocsize/reverseMapper';
import { makeMessageFtsDocsize } from '../../factories/messageFtsDocsize';

/** A row of `messages`, which the triggers index. */
function messageRow(id: bigint) {
  return {
    id,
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
  };
}

describe('messageFtsDocsize repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      await db.messages.create({ data: messageRow(1234567890123456789n) });
      await db.messages.create({ data: messageRow(1234567890123456790n) });
    });
  });
  afterEach(() => database.close());

  test('toMessageFtsDocsize maps a row without losing precision', () => {
    const row = { id: 1234567890123456789n, sz: new Uint8Array([3, 2]) };
    expect(toMessageFtsDocsize(row)).toEqual(makeMessageFtsDocsize());
  });

  test('toMessageFtsDocsizePrisma maps back', () => {
    expect(toMessageFtsDocsizePrisma(makeMessageFtsDocsize())).toEqual({
      id: 1234567890123456789n,
      sz: new Uint8Array([3, 2]),
    });
    expect(toMessageFtsDocsizePrisma(makeMessageFtsDocsize({ sz: null })).sz).toBeNull();
  });

  test('findMessageFtsDocsizeById reads an entry, or nothing', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => findMessageFtsDocsizeById(db, '1234567890123456789'));
    expect(found).toEqual(makeMessageFtsDocsize());
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsDocsizeById(db, '99'))).toBeUndefined();
  });

  test('findMessageFtsDocsizes reads by ascending id, up to the limit', async () => {
    const found = await database.run((db: Prisma.TransactionClient) => findMessageFtsDocsizes(db, 10));
    expect(found.map((entry: MessageFtsDocsize) => entry.id)).toEqual(['1234567890123456789', '1234567890123456790']);
    expect(await database.run((db: Prisma.TransactionClient) => findMessageFtsDocsizes(db, 1))).toEqual([makeMessageFtsDocsize()]);
  });

  test('countMessageFtsDocsizes counts the entries', async () => {
    expect(await database.run(countMessageFtsDocsizes)).toBe(2);
  });

  test('loadMessageFtsDocsizeMessage adds the message, if there is one', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => loadMessageFtsDocsizeMessage(db, makeMessageFtsDocsize()));
    expect(loaded.message.value).toMatchObject({ id: '1234567890123456789', content: 'the old lighthouse' });
    const orphan = await database.run((db: Prisma.TransactionClient) => loadMessageFtsDocsizeMessage(db, makeMessageFtsDocsize({ id: '99' })));
    expect(orphan.message).toEqual({ loaded: true, value: undefined });
  });
});
