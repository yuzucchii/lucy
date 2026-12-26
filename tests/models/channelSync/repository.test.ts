import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { toChannelSync } from '../../../src/models/channelSync/mapper';
import {
  advanceChannelSyncNewestId,
  countChannelSyncs,
  deleteChannelSyncsByChannelIds,
  findChannelSyncByChannelId,
  loadChannelSyncChannel,
  updateChannelSyncFields,
  upsertChannelSync,
} from '../../../src/models/channelSync/repository';
import { toChannelSyncPrisma } from '../../../src/models/channelSync/reverseMapper';
import { makeChannel } from '../../factories/channel';
import { makeChannelSync } from '../../factories/channelSync';

const SYNC = makeChannelSync();
const OTHER = makeChannelSync({ channelId: '900000000000000011', reachedStart: true });
const ROW = {
  channel_id: SYNC.channelId,
  newest_id: SYNC.newestId,
  oldest_id: SYNC.oldestId,
  reached_start: 0,
};

describe('channelSync repository', () => {
  let database: Database;

  const stored = async (): Promise<unknown> =>
    database.run((db: Prisma.TransactionClient) => findChannelSyncByChannelId(db, SYNC.channelId));

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run(async (db: Prisma.TransactionClient) => {
      await upsertChannelSync(db, SYNC);
      await upsertChannelSync(db, OTHER);
    });
  });
  afterEach(() => database.close());

  test('toChannelSync reads a row', () => {
    expect(toChannelSync(ROW)).toEqual(SYNC);
  });

  test('toChannelSyncPrisma gives the row', () => {
    expect(toChannelSyncPrisma(SYNC)).toEqual(ROW);
  });

  test('findChannelSyncByChannelId reads a state, or nothing', async () => {
    expect(await stored()).toEqual(SYNC);
    expect(await database.run((db: Prisma.TransactionClient) => findChannelSyncByChannelId(db, '1'))).toBeUndefined();
  });

  test('upsertChannelSync replaces the stored state', async () => {
    const changed = makeChannelSync({ newestId: '1100000000000000009', reachedStart: true });
    await database.run((db: Prisma.TransactionClient) => upsertChannelSync(db, changed));
    expect(await stored()).toEqual(changed);
    expect(await database.run(countChannelSyncs)).toBe(2);
  });

  test('updateChannelSyncFields writes only what is given', async () => {
    const update = (changes: { oldestId?: string; reachedStart?: boolean }): Promise<number> =>
      database.run((db: Prisma.TransactionClient) => updateChannelSyncFields(db, SYNC.channelId, changes));

    expect(await update({ oldestId: '1100000000000000001' })).toBe(1);
    expect(await stored()).toEqual(makeChannelSync({ oldestId: '1100000000000000001' }));
    expect(await update({ reachedStart: true })).toBe(1);
    expect(await stored()).toEqual(makeChannelSync({ oldestId: '1100000000000000001', reachedStart: true }));
    expect(await update({})).toBe(0);
    expect(
      await database.run((db: Prisma.TransactionClient) => updateChannelSyncFields(db, '1', { reachedStart: true })),
    ).toBe(0);
  });

  test('advanceChannelSyncNewestId moves forward only, comparing numbers', async () => {
    const advance = (messageId: string): Promise<number> =>
      database.run((db: Prisma.TransactionClient) => advanceChannelSyncNewestId(db, SYNC.channelId, messageId));

    // Shorter, so older, although it sorts after the stored one as text.
    expect(await advance('999999999999999999')).toBe(0);
    expect(await advance(SYNC.newestId)).toBe(0);
    expect(await advance('1100000000000000004')).toBe(0);
    expect(await advance('1100000000000000006')).toBe(1);
    expect(await stored()).toEqual(makeChannelSync({ newestId: '1100000000000000006' }));
    expect(await database.run((db: Prisma.TransactionClient) => advanceChannelSyncNewestId(db, '1', '2'))).toBe(0);
  });

  test('deleteChannelSyncsByChannelIds removes those states', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => deleteChannelSyncsByChannelIds(db, [SYNC.channelId, '1'])),
    ).toBe(1);
    expect(await stored()).toBeUndefined();
    expect(await database.run(countChannelSyncs)).toBe(1);
  });

  test('countChannelSyncs counts the states', async () => {
    expect(await database.run(countChannelSyncs)).toBe(2);
  });

  test('loadChannelSyncChannel adds the recorded channel, or says there is none', async () => {
    const without = await database.run((db: Prisma.TransactionClient) => loadChannelSyncChannel(db, SYNC));
    expect(without.channel).toEqual({ loaded: true, value: undefined });

    const { id, guildId } = makeChannel();
    await database.run((db: Prisma.TransactionClient) =>
      db.channels.create({ data: { id, guild_id: guildId, thread_parent_id: null, private_thread: 0 } }),
    );
    const loaded = await database.run((db: Prisma.TransactionClient) => loadChannelSyncChannel(db, SYNC));
    expect(loaded.channel).toEqual({ loaded: true, value: makeChannel() });
  });
});
