import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { type Database, openDatabase } from '../../../src/database';
import type { Prisma } from '../../../src/generated/prisma/client';
import type { CommandRegistration } from '../../../src/models/commandRegistration/domain';
import { toCommandRegistration } from '../../../src/models/commandRegistration/mapper';
import {
  countCommandRegistrations,
  findCommandRegistrationByGuildId,
  upsertCommandRegistration,
} from '../../../src/models/commandRegistration/repository';
import { toCommandRegistrationPrisma } from '../../../src/models/commandRegistration/reverseMapper';
import { makeCommandRegistration } from '../../factories/commandRegistration';

const HERE = makeCommandRegistration();
const ROW = { guild_id: '600000000000000001', digest: 'a'.repeat(64), joined_at: BigInt(Date.UTC(2026, 0, 1)) };

describe('commandRegistration repository', () => {
  let database: Database;

  const find = (guildId: string): Promise<CommandRegistration | undefined> =>
    database.run((db: Prisma.TransactionClient) => findCommandRegistrationByGuildId(db, guildId));
  const store = (registration: CommandRegistration): Promise<void> =>
    database.run((db: Prisma.TransactionClient) => upsertCommandRegistration(db, registration));

  beforeEach(async () => {
    database = await openDatabase(':memory:');
    await store(HERE);
  });
  afterEach(() => database.close());

  test('toCommandRegistration reads a row', () => {
    expect(toCommandRegistration(ROW)).toEqual(HERE);
  });

  test('toCommandRegistrationPrisma gives the row', () => {
    expect(toCommandRegistrationPrisma(HERE)).toEqual(ROW);
  });

  test('upsertCommandRegistration keeps one registration per server', async () => {
    const anew = makeCommandRegistration({ digest: 'b'.repeat(64), joinedAt: HERE.joinedAt + 1 });
    await store(anew);
    expect(await find(HERE.guildId)).toEqual(anew);
    expect(await database.run(countCommandRegistrations)).toBe(1);
  });

  test('findCommandRegistrationByGuildId reads a registration, or nothing', async () => {
    expect(await find(HERE.guildId)).toEqual(HERE);
    expect(await find('1')).toBeUndefined();
  });

  test('countCommandRegistrations counts them', async () => {
    await store(makeCommandRegistration({ guildId: '600000000000000002' }));
    expect(await database.run(countCommandRegistrations)).toBe(2);
  });
});
