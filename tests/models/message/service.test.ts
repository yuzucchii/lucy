import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { Message, MessageAuthorName } from '../../../src/models/message/domain';
import type { ListMessagesInput } from '../../../src/models/message/dto';
import { MessageNotFoundError, MessageValidationError } from '../../../src/models/message/errors';
import {
  getMessage,
  getMessageAuthorNames,
  getMessageCount,
  getMessageCountOfAuthor,
  getMessageIdsOfAuthor,
  getMessagesAround,
  getMessagesByIds,
  getMessageWithChannel,
  getMessageWithDeletion,
  getMessageWithDocsize,
  getMessageWithFts,
  getRecentMessages,
  listMessages,
  removeChannelMessages,
  removeMessages,
  requireMessage,
  saveMessages,
} from '../../../src/models/message/service';
import { makeMessage, makeSaveMessageInput } from '../../factories/message';

const FIRST = '1100000000000000001';
const MISSING = '1100000000000000009';
const TOO_LARGE = '9223372036854775808';

describe('message service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => saveMessages(db, [makeSaveMessageInput()]));
  });
  afterEach(() => database.close());

  test('saveMessages indexes the words of the author, the texts and the file names', async () => {
    const input = makeSaveMessageInput({
      id: '1100000000000000002',
      authorName: 'Zoë',
      content: 'Déjà vu',
      extraText: 'Embed Title',
      attachments: [{ name: 'plan.pdf', url: 'https://cdn.example/x' }],
    });
    const [saved] = await database.run((db: Prisma.TransactionClient) => saveMessages(db, [input]));
    expect(saved?.searchText).toBe('zoe deja vu embed title plan pdf');
    expect(await database.run((db: Prisma.TransactionClient) => getMessage(db, { id: input.id }))).toEqual(saved);
  });

  test('saveMessages keeps empty content and any name', async () => {
    const input = makeSaveMessageInput({ id: '1100000000000000002', authorName: '', content: '' });
    expect(await database.run((db: Prisma.TransactionClient) => saveMessages(db, [input]))).toEqual([
      makeMessage({ ...input, searchText: '' }),
    ]);
  });

  test('saveMessages returns only what it wrote', async () => {
    const edited = makeSaveMessageInput({ content: 'edited', editedAt: 10 });
    const older = makeSaveMessageInput({ content: 'older', editedAt: 9 });
    const written = await database.run((db: Prisma.TransactionClient) => saveMessages(db, [edited, older]));
    expect(written.map((message: Message) => message.content)).toEqual(['edited']);
    expect(await database.run((db: Prisma.TransactionClient) => saveMessages(db, [older]))).toEqual([]);
    expect(await database.run((db: Prisma.TransactionClient) => saveMessages(db, []))).toEqual([]);
  });

  test('saveMessages refuses an id that is not a snowflake, and writes nothing', async () => {
    for (const id of ['', 'abc', '-1', TOO_LARGE]) {
      const inputs = [makeSaveMessageInput({ id: '1100000000000000002' }), makeSaveMessageInput({ id })];
      await expect(database.run((db: Prisma.TransactionClient) => saveMessages(db, inputs))).rejects.toThrow(
        MessageValidationError,
      );
    }
    expect(await database.run(getMessageCount)).toBe(1);
  });

  test('getMessage returns a message or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => getMessage(db, { id: FIRST }))).toEqual(makeMessage());
    expect(await database.run((db: Prisma.TransactionClient) => getMessage(db, { id: MISSING }))).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getMessage(db, { id: 'x' }))).rejects.toThrow(
      MessageValidationError,
    );
  });

  test('requireMessage fails for a missing id', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => requireMessage(db, { id: FIRST }))).toEqual(
      makeMessage(),
    );
    await expect(database.run((db: Prisma.TransactionClient) => requireMessage(db, { id: MISSING }))).rejects.toThrow(
      MessageNotFoundError,
    );
    await expect(database.run((db: Prisma.TransactionClient) => requireMessage(db, { id: TOO_LARGE }))).rejects.toThrow(
      MessageValidationError,
    );
  });

  test('getMessagesByIds returns the stored ones', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => getMessagesByIds(db, { ids: [MISSING, FIRST] })),
    ).toEqual([makeMessage()]);
    await expect(database.run((db: Prisma.TransactionClient) => getMessagesByIds(db, { ids: [''] }))).rejects.toThrow(
      MessageValidationError,
    );
  });

  test('getRecentMessages validates the limit', async () => {
    const { channelId } = makeMessage();
    expect(
      await database.run((db: Prisma.TransactionClient) => getRecentMessages(db, { channelId, limit: 5 })),
    ).toEqual([makeMessage()]);
    await expect(
      database.run((db: Prisma.TransactionClient) => getRecentMessages(db, { channelId, limit: 0 })),
    ).rejects.toThrow(MessageValidationError);
  });

  test('getMessagesAround returns nothing around a message that is not stored', async () => {
    const around = (id: string, before: number): Promise<Message[]> =>
      database.run((db: Prisma.TransactionClient) => getMessagesAround(db, { id, before, after: 1 }));
    expect(await around(FIRST, 1)).toEqual([makeMessage()]);
    expect(await around(MISSING, 1)).toEqual([]);
    await expect(around(FIRST, -1)).rejects.toThrow(MessageValidationError);
    await expect(around('x', 1)).rejects.toThrow(MessageValidationError);
  });

  test('listMessages validates every filter', async () => {
    const list = (filter: Partial<ListMessagesInput>): Promise<Message[]> =>
      database.run((db: Prisma.TransactionClient) =>
        listMessages(db, { channelIds: [makeMessage().channelId], limit: 5, ...filter }),
      );
    expect(await list({})).toEqual([makeMessage()]);
    expect(await list({ authorIds: [makeMessage().authorId], afterId: '0', beforeId: MISSING })).toEqual([makeMessage()]);
    for (const bad of [
      { channelIds: ['x'] },
      { authorIds: [''] },
      { afterId: '-1' },
      { beforeId: TOO_LARGE },
      { excludeIds: ['x'] },
      { limit: 0 },
    ]) {
      await expect(list(bad)).rejects.toThrow(MessageValidationError);
    }
  });

  test('getMessageAuthorNames lists the authors and validates the channels', async () => {
    const { authorId, authorName, channelId } = makeMessage();
    const names = (channelIds: string[]): Promise<MessageAuthorName[]> =>
      database.run((db: Prisma.TransactionClient) => getMessageAuthorNames(db, { channelIds }));
    expect(await names([channelId])).toEqual([{ authorId, authorName, latestId: FIRST }]);
    await expect(names(['x'])).rejects.toThrow(MessageValidationError);
  });

  test('getMessageIdsOfAuthor lists the messages and validates the author and the limit', async () => {
    const { authorId } = makeMessage();
    const ids = (author: string, limit: number): Promise<string[]> =>
      database.run((db: Prisma.TransactionClient) => getMessageIdsOfAuthor(db, { authorId: author, limit }));
    expect(await ids(authorId, 5)).toEqual([FIRST]);
    expect(await ids('800000000000000009', 5)).toEqual([]);
    await expect(ids('alice', 5)).rejects.toThrow(MessageValidationError);
    await expect(ids(authorId, 0)).rejects.toThrow(MessageValidationError);
  });

  test('getMessageCountOfAuthor counts the messages and validates the author and the server', async () => {
    const { authorId, guildId } = makeMessage();
    const count = (author: string, inGuild?: string): Promise<number> =>
      database.run((db: Prisma.TransactionClient) =>
        getMessageCountOfAuthor(db, { authorId: author, guildId: inGuild }),
      );
    expect(await count(authorId)).toBe(1);
    expect(await count(authorId, guildId)).toBe(1);
    expect(await count(authorId, MISSING)).toBe(0);
    await expect(count('alice')).rejects.toThrow(MessageValidationError);
    await expect(count(authorId, 'home')).rejects.toThrow(MessageValidationError);
  });

  test('removeMessages removes by id', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => removeMessages(db, { ids: [FIRST] }))).toBe(1);
    expect(await database.run(getMessageCount)).toBe(0);
    await expect(database.run((db: Prisma.TransactionClient) => removeMessages(db, { ids: ['x'] }))).rejects.toThrow(
      MessageValidationError,
    );
  });

  test('removeChannelMessages removes by channel', async () => {
    const { channelId } = makeMessage();
    expect(
      await database.run((db: Prisma.TransactionClient) => removeChannelMessages(db, { channelIds: [channelId] })),
    ).toBe(1);
    await expect(
      database.run((db: Prisma.TransactionClient) => removeChannelMessages(db, { channelIds: ['x'] })),
    ).rejects.toThrow(MessageValidationError);
  });

  test('getMessageWithChannel loads the channel', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => getMessageWithChannel(db, { id: FIRST }));
    expect(loaded?.channel).toEqual({ loaded: true, value: undefined });
    expect(
      await database.run((db: Prisma.TransactionClient) => getMessageWithChannel(db, { id: MISSING })),
    ).toBeUndefined();
  });

  test('getMessageWithFts loads the index entry', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => getMessageWithFts(db, { id: FIRST }));
    expect(loaded?.fts.value?.rowid).toBe(FIRST);
    expect(
      await database.run((db: Prisma.TransactionClient) => getMessageWithFts(db, { id: MISSING })),
    ).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getMessageWithFts(db, { id: 'x' }))).rejects.toThrow(
      MessageValidationError,
    );
  });

  test('getMessageWithDocsize loads the recorded size', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => getMessageWithDocsize(db, { id: FIRST }));
    expect(loaded?.docsize.value?.id).toBe(FIRST);
    expect(
      await database.run((db: Prisma.TransactionClient) => getMessageWithDocsize(db, { id: MISSING })),
    ).toBeUndefined();
    await expect(
      database.run((db: Prisma.TransactionClient) => getMessageWithDocsize(db, { id: 'x' })),
    ).rejects.toThrow(MessageValidationError);
  });

  test('getMessageWithDeletion loads the deletion record', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => getMessageWithDeletion(db, { id: FIRST }));
    expect(loaded?.deletion).toEqual({ loaded: true, value: undefined });
    expect(
      await database.run((db: Prisma.TransactionClient) => getMessageWithDeletion(db, { id: MISSING })),
    ).toBeUndefined();
    await expect(
      database.run((db: Prisma.TransactionClient) => getMessageWithDeletion(db, { id: 'x' })),
    ).rejects.toThrow(MessageValidationError);
  });

  test('getMessageCount counts the messages', async () => {
    expect(await database.run(getMessageCount)).toBe(1);
  });
});
