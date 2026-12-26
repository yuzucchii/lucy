import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { ChannelSyncNotFoundError, ChannelSyncValidationError } from '../../../src/models/channelSync/errors';
import {
  advanceChannelSync,
  getChannelSync,
  getChannelSyncCount,
  getChannelSyncWithChannel,
  removeChannelSyncs,
  requireChannelSync,
  saveChannelSync,
  updateChannelSync,
} from '../../../src/models/channelSync/service';
import { makeChannelSync } from '../../factories/channelSync';

const SYNC = makeChannelSync();
const { channelId, newestId, oldestId, reachedStart } = SYNC;
const INPUT = { channelId, newestId, oldestId, reachedStart };
const MISSING = '900000000000000099';

describe('channelSync service', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => saveChannelSync(db, INPUT));
  });
  afterEach(() => database.close());

  test('saveChannelSync writes the state and refuses a bad id', async () => {
    const input = { ...INPUT, reachedStart: true };
    expect(await database.run((db: Prisma.TransactionClient) => saveChannelSync(db, input))).toEqual(
      makeChannelSync({ reachedStart: true }),
    );
    await expect(
      database.run((db: Prisma.TransactionClient) => saveChannelSync(db, { ...INPUT, newestId: '' })),
    ).rejects.toThrow(ChannelSyncValidationError);
  });

  test('getChannelSync returns a state or nothing', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => getChannelSync(db, { channelId }))).toEqual(SYNC);
    expect(
      await database.run((db: Prisma.TransactionClient) => getChannelSync(db, { channelId: MISSING })),
    ).toBeUndefined();
    await expect(
      database.run((db: Prisma.TransactionClient) => getChannelSync(db, { channelId: 'x' })),
    ).rejects.toThrow(ChannelSyncValidationError);
  });

  test('requireChannelSync fails for a channel without a state', async () => {
    expect(await database.run((db: Prisma.TransactionClient) => requireChannelSync(db, { channelId }))).toEqual(SYNC);
    await expect(
      database.run((db: Prisma.TransactionClient) => requireChannelSync(db, { channelId: MISSING })),
    ).rejects.toThrow(ChannelSyncNotFoundError);
    await expect(
      database.run((db: Prisma.TransactionClient) => requireChannelSync(db, { channelId: '' })),
    ).rejects.toThrow(ChannelSyncValidationError);
  });

  test('updateChannelSync changes what is given', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => updateChannelSync(db, { channelId, reachedStart: true })),
    ).toBe(1);
    expect(await database.run((db: Prisma.TransactionClient) => getChannelSync(db, { channelId }))).toEqual(
      makeChannelSync({ reachedStart: true }),
    );
    expect(
      await database.run((db: Prisma.TransactionClient) =>
        updateChannelSync(db, { channelId: MISSING, reachedStart: true }),
      ),
    ).toBe(0);
    expect(await database.run(getChannelSyncCount)).toBe(1);
    await expect(
      database.run((db: Prisma.TransactionClient) => updateChannelSync(db, { channelId, oldestId: 'x' })),
    ).rejects.toThrow(ChannelSyncValidationError);
  });

  test('advanceChannelSync says whether the state moved', async () => {
    const messageId = '1100000000000000006';
    expect(await database.run((db: Prisma.TransactionClient) => advanceChannelSync(db, { channelId, messageId }))).toBe(
      true,
    );
    expect(await database.run((db: Prisma.TransactionClient) => advanceChannelSync(db, { channelId, messageId }))).toBe(
      false,
    );
    await expect(
      database.run((db: Prisma.TransactionClient) => advanceChannelSync(db, { channelId, messageId: 'x' })),
    ).rejects.toThrow(ChannelSyncValidationError);
  });

  test('removeChannelSyncs removes by channel', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => removeChannelSyncs(db, { channelIds: [channelId] })),
    ).toBe(1);
    await expect(
      database.run((db: Prisma.TransactionClient) => removeChannelSyncs(db, { channelIds: ['x'] })),
    ).rejects.toThrow(ChannelSyncValidationError);
  });

  test('getChannelSyncCount counts the states', async () => {
    expect(await database.run(getChannelSyncCount)).toBe(1);
  });

  test('getChannelSyncWithChannel loads the channel', async () => {
    const loaded = await database.run((db: Prisma.TransactionClient) => getChannelSyncWithChannel(db, { channelId }));
    expect(loaded?.channel).toEqual({ loaded: true, value: undefined });
    expect(
      await database.run((db: Prisma.TransactionClient) => getChannelSyncWithChannel(db, { channelId: MISSING })),
    ).toBeUndefined();
  });
});
