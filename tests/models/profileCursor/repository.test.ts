import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import { toProfileCursor } from '../../../src/models/profileCursor/mapper';
import {
  countProfileCursors,
  deleteProfileCursors,
  findProfileCursorByChannelId,
  upsertProfileCursor,
} from '../../../src/models/profileCursor/repository';
import { toProfileCursorPrisma } from '../../../src/models/profileCursor/reverseMapper';
import { makeProfileCursor } from '../../factories/profileCursor';

const GENERAL = makeProfileCursor();
const ROW = { channel_id: '900000000000000010', message_id: 1_100_000_000_000_000_001n };

describe('profileCursor repository', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await database.run((db: Prisma.TransactionClient) => upsertProfileCursor(db, GENERAL));
  });
  afterEach(() => database.close());

  test('toProfileCursor reads a row', () => {
    expect(toProfileCursor(ROW)).toEqual(GENERAL);
  });

  test('toProfileCursorPrisma gives the row', () => {
    expect(toProfileCursorPrisma(GENERAL)).toEqual(ROW);
  });

  test('upsertProfileCursor replaces the position of a channel', async () => {
    const moved = makeProfileCursor({ messageId: '9223372036854775807' });
    await database.run((db: Prisma.TransactionClient) => upsertProfileCursor(db, moved));
    expect(
      await database.run((db: Prisma.TransactionClient) => findProfileCursorByChannelId(db, GENERAL.channelId)),
    ).toEqual(moved);
    expect(await database.run(countProfileCursors)).toBe(1);
  });

  test('findProfileCursorByChannelId reads a position, or nothing', async () => {
    expect(
      await database.run((db: Prisma.TransactionClient) => findProfileCursorByChannelId(db, GENERAL.channelId)),
    ).toEqual(GENERAL);
    expect(await database.run((db: Prisma.TransactionClient) => findProfileCursorByChannelId(db, '1'))).toBeUndefined();
  });

  test('deleteProfileCursors forgets every position', async () => {
    const other = makeProfileCursor({ channelId: '900000000000000011' });
    await database.run((db: Prisma.TransactionClient) => upsertProfileCursor(db, other));
    await database.run(deleteProfileCursors);
    expect(await database.run(countProfileCursors)).toBe(0);
  });

  test('countProfileCursors counts the positions', async () => {
    expect(await database.run(countProfileCursors)).toBe(1);
  });
});
