import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { toChannel } from '../../../src/models/channel/mapper';
import {
  countChannels,
  deleteChannelsByIds,
  findChannelById,
  findChannelsByGuild,
  findThreadIdsByParent,
  loadChannelMessages,
  loadChannelSync,
  loadChannelThreadParent,
  loadChannelThreads,
  upsertChannel,
} from '../../../src/models/channel/repository';
import { toChannelPrisma } from '../../../src/models/channel/reverseMapper';
import { toMessagePrisma } from '../../../src/models/message/reverseMapper';
import { makeChannel } from '../../factories/channel';
import { makeChannelSync } from '../../factories/channelSync';
import { makeMessage } from '../../factories/message';

const PARENT = makeChannel();
const THREAD = makeChannel({ id: '900000000000000020', threadParentId: PARENT.id, privateThread: true });
const ELSEWHERE = makeChannel({ id: '900000000000000030', guildId: '900000000000000002' });

describe('channel repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      for (const channel of [THREAD, PARENT, ELSEWHERE]) await upsertChannel(db, channel);
    });
  });
  afterEach(() => database.close());

  test('toChannel reads a row', () => {
    const row = { id: THREAD.id, guild_id: THREAD.guildId, thread_parent_id: PARENT.id, private_thread: 1 };
    expect(toChannel(row)).toEqual(THREAD);
  });

  test('toChannelPrisma gives the row', () => {
    expect(toChannelPrisma(THREAD)).toEqual({
      id: THREAD.id,
      guild_id: THREAD.guildId,
      thread_parent_id: PARENT.id,
      private_thread: 1,
    });
  });

  test('findChannelById reads a channel, or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findChannelById(db, THREAD.id))).toEqual(THREAD);
    expect(await database.run((db: Prisma.TransactionClient) => findChannelById(db, '1'))).toBeUndefined();
  });

  test('findChannelsByGuild returns the channels of that server by id', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findChannelsByGuild(db, PARENT.guildId))).toEqual([
      PARENT,
      THREAD,
    ]);
  });

  test('findThreadIdsByParent returns the thread ids', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => findThreadIdsByParent(db, PARENT.id))).toEqual([
      THREAD.id,
    ]);
    expect(await database.run((db: Prisma.TransactionClient) => findThreadIdsByParent(db, THREAD.id))).toEqual([]);
  });

  test('upsertChannel replaces what was recorded', async () => {
    const changed = makeChannel({ threadParentId: ELSEWHERE.id, privateThread: true });
    await database.run((db: Prisma.TransactionClient) => upsertChannel(db, changed));
    expect(await database.run((db: Prisma.TransactionClient) => findChannelById(db, PARENT.id))).toEqual(changed);
    expect(await database.run(countChannels)).toBe(3);
  });

  test('deleteChannelsByIds removes those channels', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => deleteChannelsByIds(db, [PARENT.id, THREAD.id, '1'])),
    ).toBe(2);
    expect(await database.run(countChannels)).toBe(1);
  });

  test('countChannels counts the channels', async () => {
    expect(await database.run(countChannels)).toBe(3);
  });

  test('loadChannelThreadParent adds the parent of a thread', async () => {
    const thread = await database.run((db: Prisma.TransactionClient) => loadChannelThreadParent(db, THREAD));
    expect(thread.threadParent).toEqual({ loaded: true, value: PARENT });
    const parent = await database.run((db: Prisma.TransactionClient) => loadChannelThreadParent(db, PARENT));
    expect(parent.threadParent).toEqual({ loaded: true, value: undefined });
  });

  test('loadChannelThreads adds the threads', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => loadChannelThreads(db, PARENT));
    expect(loaded.threads).toEqual({ loaded: true, value: [THREAD] });
  });

  test('loadChannelSync adds the history state, or says there is none', async () => {
    const without = await database.run((db: Prisma.TransactionClient) => loadChannelSync(db, PARENT));
    expect(without.sync).toEqual({ loaded: true, value: undefined });

    const { channelId, newestId, oldestId } = makeChannelSync();
    await database.run((db: Prisma.TransactionClient) =>
      db.channel_sync.create({
        data: { channel_id: channelId, newest_id: newestId, oldest_id: oldestId, reached_start: 0 },
      }),
    );
    const loaded = await database.run((db: Prisma.TransactionClient) => loadChannelSync(db, PARENT));
    expect(loaded.sync).toEqual({ loaded: true, value: makeChannelSync() });
  });

  test('loadChannelMessages adds the latest messages, oldest first', async () => {
    const messages = [
      makeMessage(),
      makeMessage({ id: '1100000000000000002' }),
      makeMessage({ id: '1100000000000000003' }),
      makeMessage({ id: '1100000000000000004', channelId: THREAD.id }),
    ];
    await database.run((db: Prisma.TransactionClient) =>
      db.messages.createMany({ data: messages.map(toMessagePrisma) }),
    );
    const loaded = await database.run((db: Prisma.TransactionClient) => loadChannelMessages(db, PARENT, 2));
    expect(loaded.messages.value).toEqual(messages.slice(1, 3));
  });
});
