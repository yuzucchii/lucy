import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { ChannelNotFoundError, ChannelValidationError } from '../../../src/models/channel/errors';
import {
  getChannel,
  getChannelCount,
  getChannelsByGuild,
  getChannelWithMessages,
  getChannelWithSync,
  getChannelWithThreadParent,
  getChannelWithThreads,
  getThreadIds,
  hasChannel,
  removeChannels,
  requireChannel,
  saveChannel,
} from '../../../src/models/channel/service';
import { makeChannel } from '../../factories/channel';

const PARENT = makeChannel();
const THREAD = makeChannel({ id: '900000000000000020', threadParentId: PARENT.id });
const MISSING = '900000000000000099';

describe('channel service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      for (const { id, guildId, threadParentId, privateThread } of [PARENT, THREAD]) {
        await saveChannel(db, { id, guildId, threadParentId, privateThread });
      }
    });
  });
  afterEach(() => database.close());

  test('saveChannel records a channel and refuses a bad id', async () => {
    const input = { id: '900000000000000030', guildId: PARENT.guildId, threadParentId: null, privateThread: false };
    expect(await database.run((db: Prisma.TransactionClient) => saveChannel(db, input))).toEqual(
      makeChannel({ id: input.id }),
    );
    await expect(
      database.run((db: Prisma.TransactionClient) => saveChannel(db, { ...input, threadParentId: '' })),
    ).rejects.toThrow(ChannelValidationError);
  });

  test('getChannel returns a channel or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => getChannel(db, { id: PARENT.id }))).toEqual(PARENT);
    expect(await database.run((db: Prisma.TransactionClient) => getChannel(db, { id: MISSING }))).toBeUndefined();
    await expect(database.run((db: Prisma.TransactionClient) => getChannel(db, { id: 'x' }))).rejects.toThrow(
      ChannelValidationError,
    );
  });

  test('requireChannel fails for a missing id', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => requireChannel(db, { id: PARENT.id }))).toEqual(PARENT);
    await expect(database.run((db: Prisma.TransactionClient) => requireChannel(db, { id: MISSING }))).rejects.toThrow(
      ChannelNotFoundError,
    );
    await expect(database.run((db: Prisma.TransactionClient) => requireChannel(db, { id: '' }))).rejects.toThrow(
      ChannelValidationError,
    );
  });

  test('hasChannel says whether it is recorded', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => hasChannel(db, { id: PARENT.id }))).toBe(true);
    expect(await database.run((db: Prisma.TransactionClient) => hasChannel(db, { id: MISSING }))).toBe(false);
  });

  test('getChannelsByGuild lists the channels of a server', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => getChannelsByGuild(db, { guildId: PARENT.guildId })),
    ).toEqual([PARENT, THREAD]);
    await expect(
      database.run((db: Prisma.TransactionClient) => getChannelsByGuild(db, { guildId: 'x' })),
    ).rejects.toThrow(ChannelValidationError);
  });

  test('getThreadIds lists the threads', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => getThreadIds(db, { id: PARENT.id }))).toEqual([
      THREAD.id,
    ]);
    await expect(database.run((db: Prisma.TransactionClient) => getThreadIds(db, { id: 'x' }))).rejects.toThrow(
      ChannelValidationError,
    );
  });

  test('removeChannels removes by id', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => removeChannels(db, { ids: [PARENT.id, THREAD.id] })),
    ).toBe(2);
    await expect(database.run((db: Prisma.TransactionClient) => removeChannels(db, { ids: ['x'] }))).rejects.toThrow(
      ChannelValidationError,
    );
  });

  test('getChannelCount counts the channels', async () => {
    expect(await database.run(getChannelCount)).toBe(2);
  });

  test('getChannelWithThreadParent loads the parent', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) =>
      getChannelWithThreadParent(db, { id: THREAD.id }),
    );
    expect(loaded?.threadParent).toEqual({ loaded: true, value: PARENT });
    expect(
      await database.run((db: Prisma.TransactionClient) => getChannelWithThreadParent(db, { id: MISSING })),
    ).toBeUndefined();
  });

  test('getChannelWithThreads loads the threads', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => getChannelWithThreads(db, { id: PARENT.id }));
    expect(loaded?.threads).toEqual({ loaded: true, value: [THREAD] });
    expect(
      await database.run((db: Prisma.TransactionClient) => getChannelWithThreads(db, { id: MISSING })),
    ).toBeUndefined();
  });

  test('getChannelWithSync loads the history state', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => getChannelWithSync(db, { id: PARENT.id }));
    expect(loaded?.sync).toEqual({ loaded: true, value: undefined });
    expect(
      await database.run((db: Prisma.TransactionClient) => getChannelWithSync(db, { id: MISSING })),
    ).toBeUndefined();
  });

  test('getChannelWithMessages loads the messages and validates the limit', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) =>
      getChannelWithMessages(db, { id: PARENT.id, limit: 3 }),
    );
    expect(loaded?.messages).toEqual({ loaded: true, value: [] });
    expect(
      await database.run((db: Prisma.TransactionClient) => getChannelWithMessages(db, { id: MISSING, limit: 3 })),
    ).toBeUndefined();
    await expect(
      database.run((db: Prisma.TransactionClient) => getChannelWithMessages(db, { id: PARENT.id, limit: 0 })),
    ).rejects.toThrow(ChannelValidationError);
  });
});
