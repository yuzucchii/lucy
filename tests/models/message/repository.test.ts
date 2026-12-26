import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { Message } from '../../../src/models/message/domain';
import { MessageDataError } from '../../../src/models/message/errors';
import { toMessage } from '../../../src/models/message/mapper';
import {
  countMessages,
  deleteMessagesByChannelIds,
  deleteMessagesByIds,
  findMessageById,
  findMessagesByIds,
  findRecentMessagesByChannel,
  loadMessageChannel,
  loadMessageDeletion,
  loadMessageDocsize,
  loadMessageFts,
  upsertMessages,
} from '../../../src/models/message/repository';
import { toMessagePrisma } from '../../../src/models/message/reverseMapper';
import { makeChannel } from '../../factories/channel';
import { makeDeletedMessage } from '../../factories/deletedMessage';
import { makeMessage } from '../../factories/message';
import { makeMessageFts } from '../../factories/messageFts';

const FIRST = '1100000000000000001';
const SECOND = '1100000000000000002';
const THIRD = '1100000000000000003';
const OTHER = '900000000000000011';

describe('message repository', () => {
  let database: Database;

  const matching = async (word: string): Promise<unknown> =>
    database.run(
      (db: Prisma.TransactionClient) =>
        db.$queryRaw`SELECT CAST(rowid AS TEXT) AS id FROM messages_fts WHERE messages_fts MATCH ${word}`,
    );

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) =>
      upsertMessages(db, [
        makeMessage(),
        makeMessage({ id: SECOND, content: 'second' }),
        makeMessage({ id: THIRD, channelId: OTHER, content: 'third' }),
      ]),
    );
  });
  afterEach(() => database.close());

  test('toMessage reads a row, and refuses attachments that are not a list of files', () => {
    const row = toMessagePrisma(makeMessage({ editedAt: 5, botExchange: true }));
    expect(toMessage(row)).toEqual(makeMessage({ editedAt: 5, botExchange: true }));
    expect(() => toMessage({ ...row, attachments: 'not json' })).toThrow(MessageDataError);
    expect(() => toMessage({ ...row, attachments: '[{"name":"a"}]' })).toThrow(MessageDataError);
  });

  test('toMessagePrisma gives the row, without other keys in the attachments', () => {
    const file = { name: 'plan.pdf', url: 'https://cdn.example/plan.pdf', size: 3 };
    expect(toMessagePrisma(makeMessage({ attachments: [file] }))).toMatchObject({
      id: 1_100_000_000_000_000_001n,
      attachments: '[{"name":"plan.pdf","url":"https://cdn.example/plan.pdf"}]',
      created_at: 1_767_225_600_000n,
      edited_at: null,
      bot_exchange: 0,
    });
  });

  test('findMessageById reads a message exactly, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findMessageById(db, FIRST))).toEqual(makeMessage());
    expect(
      await database.run((db: Prisma.TransactionClient) => findMessageById(db, '1100000000000000009')),
    ).toBeUndefined();
  });

  test('findMessagesByIds returns the stored ones by id', async () => {
    const found = await database.run((db: Prisma.TransactionClient) =>
      findMessagesByIds(db, [THIRD, '1100000000000000009', FIRST]),
    );
    expect(found).toEqual([makeMessage(), makeMessage({ id: THIRD, channelId: OTHER, content: 'third' })]);
  });

  test('findRecentMessagesByChannel returns the latest, oldest first', async () => {
    const channelId = makeMessage().channelId;
    const all = await database.run((db: Prisma.TransactionClient) => findRecentMessagesByChannel(db, channelId, 10));
    expect(all.map((message: Message) => message.id)).toEqual([FIRST, SECOND]);
    const latest = await database.run((db: Prisma.TransactionClient) => findRecentMessagesByChannel(db, channelId, 1));
    expect(latest.map((message: Message) => message.id)).toEqual([SECOND]);
  });

  test('upsertMessages writes exactly what it was given', async () => {
    const message = makeMessage({
      id: '9223372036854775807',
      content: 'Line one\n\n  "two" \\ 🌊 ```js\nx()\n```',
      attachments: [{ name: 'plan.pdf', url: 'https://cdn.example/plan.pdf' }],
      extraText: 'embed',
      editedAt: 1_767_225_700_000,
      botExchange: true,
    });
    expect(await database.run((db: Prisma.TransactionClient) => upsertMessages(db, [message]))).toEqual([message.id]);
    expect(await database.run((db: Prisma.TransactionClient) => findMessageById(db, message.id))).toEqual(message);
  });

  test('upsertMessages applies a newer version to the search index, and skips an older one', async () => {
    const newer = makeMessage({ content: 'harbour', searchText: 'harbour', editedAt: 10 });
    expect(await database.run((db: Prisma.TransactionClient) => upsertMessages(db, [newer]))).toEqual([FIRST]);
    expect(
      await database.run((db: Prisma.TransactionClient) => upsertMessages(db, [makeMessage({ editedAt: 9 })])),
    ).toEqual([]);

    expect(await database.run((db: Prisma.TransactionClient) => findMessageById(db, FIRST))).toEqual(newer);
    expect(await matching('harbour')).toEqual([{ id: FIRST }]);
    expect(await matching('lighthouse')).not.toContainEqual({ id: FIRST });
  });

  test('upsertMessages takes a large batch, and an empty one', async () => {
    const many = Array.from({ length: 5_000 }, (_: unknown, i: number) =>
      makeMessage({ id: `${1_200_000_000_000_000_000n + BigInt(i)}` }),
    );
    expect(await database.run((db: Prisma.TransactionClient) => upsertMessages(db, many))).toHaveLength(5_000);
    expect(await database.run((db: Prisma.TransactionClient) => upsertMessages(db, []))).toEqual([]);
  });

  test('deleteMessagesByIds removes those messages, also from the search index', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => deleteMessagesByIds(db, [FIRST, '1100000000000000009'])),
    ).toBe(1);
    expect(await database.run((db: Prisma.TransactionClient) => findMessageById(db, FIRST))).toBeUndefined();
    expect(await matching('lighthouse')).not.toContainEqual({ id: FIRST });
  });

  test('deleteMessagesByChannelIds removes the messages of those channels', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => deleteMessagesByChannelIds(db, [makeMessage().channelId])),
    ).toBe(2);
    expect(await database.run(countMessages)).toBe(1);
  });

  test('countMessages counts the messages', async () => {
    expect(await database.run(countMessages)).toBe(3);
  });

  test('loadMessageChannel adds the recorded channel, or says there is none', async () => {
    const without = await database.run((db: Prisma.TransactionClient) => loadMessageChannel(db, makeMessage()));
    expect(without.channel).toEqual({ loaded: true, value: undefined });

    const { id, guildId } = makeChannel();
    await database.run((db: Prisma.TransactionClient) =>
      db.channels.create({ data: { id, guild_id: guildId, thread_parent_id: null, private_thread: 0 } }),
    );
    const loaded = await database.run((db: Prisma.TransactionClient) => loadMessageChannel(db, makeMessage()));
    expect(loaded.channel).toEqual({ loaded: true, value: makeChannel() });
  });

  test('loadMessageFts adds the index entry, or says there is none', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => loadMessageFts(db, makeMessage()));
    expect(loaded.fts.value).toEqual(
      makeMessageFts({
        rowid: FIRST,
        searchText: 'alice the lighthouse is lit',
        scope: 'g900000000000000001 c900000000000000010',
      }),
    );
    const unknown = makeMessage({ id: '1100000000000000009' });
    const without = await database.run((db: Prisma.TransactionClient) => loadMessageFts(db, unknown));
    expect(without.fts).toEqual({ loaded: true, value: undefined });
  });

  test('loadMessageDocsize adds the recorded size, or says there is none', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => loadMessageDocsize(db, makeMessage()));
    expect(loaded.docsize.value?.id).toBe(FIRST);
    // Five words of text and two of scope.
    expect(loaded.docsize.value?.sz).toEqual(new Uint8Array([5, 2]));
    const unknown = makeMessage({ id: '1100000000000000009' });
    const without = await database.run((db: Prisma.TransactionClient) => loadMessageDocsize(db, unknown));
    expect(without.docsize).toEqual({ loaded: true, value: undefined });
  });

  test('loadMessageDeletion adds the deletion record, which a stored message normally has not', async () => {
    const without = await database.run((db: Prisma.TransactionClient) => loadMessageDeletion(db, makeMessage()));
    expect(without.deletion).toEqual({ loaded: true, value: undefined });

    await database.run((db: Prisma.TransactionClient) =>
      db.deleted_messages.create({ data: { id: BigInt(FIRST) } }),
    );
    const loaded = await database.run((db: Prisma.TransactionClient) => loadMessageDeletion(db, makeMessage()));
    expect(loaded.deletion).toEqual({ loaded: true, value: makeDeletedMessage({ id: FIRST }) });
  });
});
