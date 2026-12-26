import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { SaveLucyChannelInput } from '../../../src/models/lucyChannel/dto';
import { LucyChannelValidationError } from '../../../src/models/lucyChannel/errors';
import {
  getGuildLucyChannel,
  getLucyChannel,
  getLucyChannelCount,
  getLucyChannels,
  removeLucyChannel,
  saveLucyChannel,
} from '../../../src/models/lucyChannel/service';
import { makeLucyChannel } from '../../factories/lucyChannel';

const HERE = makeLucyChannel();
const WHERE = { channelId: HERE.channelId };

describe('lucyChannel service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => saveLucyChannel(db, HERE));
  });
  afterEach(() => database.close());

  test('saveLucyChannel refuses what is not a server or a channel', async () => {
    const bad: SaveLucyChannelInput[] = [
      { ...HERE, channelId: 'lucy' },
      { ...HERE, guildId: '' },
    ];
    for (const input of bad) {
      await expect(database.run((db: Prisma.TransactionClient) => saveLucyChannel(db, input))).rejects.toThrow(
        LucyChannelValidationError,
      );
    }
    expect(await database.run(getLucyChannels)).toEqual([HERE]);
  });

  test('getGuildLucyChannel says which channel a server has', async () => {
    const find = (guildId: string) =>
      database.run((db: Prisma.TransactionClient) => getGuildLucyChannel(db, { guildId }));
    expect(await find(HERE.guildId)).toEqual(HERE);
    expect(await find('1')).toBeUndefined();
    await expect(find('here')).rejects.toThrow(LucyChannelValidationError);
  });

  test('getLucyChannel says whether a channel is one of them', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => getLucyChannel(db, WHERE))).toEqual(HERE);
    expect(
      await database.run((db: Prisma.TransactionClient) => getLucyChannel(db, { channelId: '1' })),
    ).toBeUndefined();
    await expect(
      database.run((db: Prisma.TransactionClient) => getLucyChannel(db, { channelId: 'x' })),
    ).rejects.toThrow(LucyChannelValidationError);
  });

  test('getLucyChannels lists them', async () => {
    expect(await database.run(getLucyChannels)).toEqual([HERE]);
  });

  test('removeLucyChannel forgets it', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => removeLucyChannel(db, WHERE))).toBe(true);
    expect(await database.run(getLucyChannels)).toEqual([]);
    await expect(
      database.run((db: Prisma.TransactionClient) => removeLucyChannel(db, { channelId: '' })),
    ).rejects.toThrow(LucyChannelValidationError);
  });

  test('getLucyChannelCount counts them', async () => {
    expect(await database.run(getLucyChannelCount)).toBe(1);
  });
});
