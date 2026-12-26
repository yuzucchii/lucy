import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { LucyChannel } from '../../../src/models/lucyChannel/domain';
import { toLucyChannel } from '../../../src/models/lucyChannel/mapper';
import {
  countLucyChannels,
  deleteLucyChannelById,
  findLucyChannelByGuildId,
  findLucyChannelById,
  findLucyChannels,
  upsertLucyChannel,
} from '../../../src/models/lucyChannel/repository';
import { toLucyChannelPrisma } from '../../../src/models/lucyChannel/reverseMapper';
import { makeLucyChannel } from '../../factories/lucyChannel';

const HERE = makeLucyChannel();
const THERE = makeLucyChannel({ guildId: '600000000000000002', channelId: '900000000000000002' });
const ROW = { guild_id: '600000000000000001', channel_id: '900000000000000001' };

describe('lucyChannel repository', () => {
  let database: Database;

  const all = (): Promise<LucyChannel[]> => database.run(findLucyChannels);
  const store = (channel: LucyChannel): Promise<void> =>
    database.run((db: Prisma.TransactionClient) => upsertLucyChannel(db, channel));

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    for (const channel of [THERE, HERE]) await store(channel);
  });
  afterEach(() => database.close());

  test('toLucyChannel reads a row', () => {
    expect(toLucyChannel(ROW)).toEqual(HERE);
  });

  test('toLucyChannelPrisma gives the row', () => {
    expect(toLucyChannelPrisma(HERE)).toEqual(ROW);
  });

  test('upsertLucyChannel keeps one channel per server', async () => {
    const anew = makeLucyChannel({ channelId: '900000000000000003' });
    await store(anew);
    expect(await all()).toEqual([anew, THERE]);
  });

  test('findLucyChannelByGuildId reads the channel of a server, or nothing', async () => {
    const find = (guildId: string): Promise<LucyChannel | undefined> =>
      database.run((db: Prisma.TransactionClient) => findLucyChannelByGuildId(db, guildId));
    expect(await find(HERE.guildId)).toEqual(HERE);
    expect(await find('1')).toBeUndefined();
  });

  test('findLucyChannelById reads a channel, or nothing', async () => {
    const find = (channelId: string): Promise<LucyChannel | undefined> =>
      database.run((db: Prisma.TransactionClient) => findLucyChannelById(db, channelId));
    expect(await find(THERE.channelId)).toEqual(THERE);
    expect(await find('1')).toBeUndefined();
  });

  test('findLucyChannels orders by server', async () => {
    expect(await all()).toEqual([HERE, THERE]);
  });

  test('deleteLucyChannelById says whether there was one', async () => {
    const remove = (): Promise<boolean> =>
      database.run((db: Prisma.TransactionClient) => deleteLucyChannelById(db, HERE.channelId));
    expect(await remove()).toBe(true);
    expect(await remove()).toBe(false);
    expect(await all()).toEqual([THERE]);
  });

  test('countLucyChannels counts them', async () => {
    expect(await database.run(countLucyChannels)).toBe(2);
  });
});
