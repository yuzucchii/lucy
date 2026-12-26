import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { z } from 'zod';
import { type Database, openDatabase } from '../src/database';
import type { Prisma } from '../src/generated/prisma/client';
import { getLatestSpawnedAgents, recordSpawnedAgent, type SpawnedAgent } from '../src/models';
import { MessageStore, type StoredMessage } from '../src/storage/messageStore';
import { id, message } from './helpers';

describe('the database connection', () => {
  test('keeps a write asked for during a transaction out of it, so that a rollback cannot take it', async () => {
    const database = await openDatabase(':memory:');
    let fail: () => void = (): void => undefined;
    const held = new Promise<void>((done: () => void): void => {
      fail = done;
    });

    const failing = database.transaction(async (db: Prisma.TransactionClient): Promise<void> => {
      await recordSpawnedAgent(db, { name: 'inside', startedAt: 1 });
      await held;
      throw new Error('rolled back');
    });
    const beside = database.run((db: Prisma.TransactionClient) =>
      recordSpawnedAgent(db, { name: 'beside', startedAt: 2 }),
    );
    fail();
    await expect(failing).rejects.toThrow('rolled back');
    await beside;

    const stored = await database.run((db: Prisma.TransactionClient) => getLatestSpawnedAgents(db, { limit: 10 }));
    expect(stored.map((agent: SpawnedAgent): string => agent.name)).toEqual(['beside']);
    await database.close();
  });
});

/** The tables that came with access levels, profiles, agent and lucy channels and command registration. */
const NEW_TABLES = [
  'command_registrations',
  'allowed_users',
  'profiles',
  'profile_opt_outs',
  'profile_cursors',
  'agent_channels',
  'lucy_channels',
];

const tablesSchema = z.array(z.object({ name: z.string() }));
const countSchema = z.tuple([z.object({ n: z.coerce.number() })]);

/** Every table with the number of its rows. */
async function rowCounts(database: Database): Promise<Record<string, number>> {
  return database.run(async (db: Prisma.TransactionClient): Promise<Record<string, number>> => {
    const tables = tablesSchema.parse(await db.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type = 'table'"));
    const counts: Record<string, number> = {};
    for (const { name } of tables) {
      counts[name] = countSchema.parse(await db.$queryRawUnsafe(`SELECT count(*) AS n FROM "${name}"`))[0].n;
    }
    return counts;
  });
}

describe('a database from before access levels and profiles', () => {
  test('gets the new tables and keeps every row it had', async () => {
    const folder = mkdtempSync(join(tmpdir(), 'upgrade-'));
    const old = join(folder, 'old.db');
    const filled = await openDatabase(old);
    const store = new MessageStore(filled);
    await store.upsert([message(1, 'first words'), message(2, 'second words'), message(3, 'third words')]);
    await store.delete([id(3)]);
    await filled.run((db: Prisma.TransactionClient) => recordSpawnedAgent(db, { name: 'kid', startedAt: 1 }));
    const rows = await rowCounts(filled);
    // As it was before: without the tables, which hold nothing yet.
    await filled.run(async (db: Prisma.TransactionClient): Promise<void> => {
      for (const table of NEW_TABLES) await db.$executeRawUnsafe(`DROP TABLE ${table}`);
    });
    await filled.close();

    const copy = join(folder, 'copy.db');
    copyFileSync(old, copy);
    const upgraded = await openDatabase(copy);
    const after = await new MessageStore(upgraded).recent(message(1, '').channelId, 10);
    const counted = await rowCounts(upgraded);
    await upgraded.close();

    expect(rows.messages).toBe(2);
    expect(after.map((stored: StoredMessage): string => stored.content)).toEqual(['first words', 'second words']);
    expect(counted).toEqual(rows);
    expect(NEW_TABLES.map((table: string): number | undefined => counted[table])).toEqual([0, 0, 0, 0, 0, 0, 0]);
  });
});
