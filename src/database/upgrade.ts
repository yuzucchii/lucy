import { rmSync } from 'node:fs';
import { z } from 'zod';
import type { PrismaClient } from '../generated/prisma/client';
import { backUp } from './backup';
import { DatabaseTooNewError, DatabaseUpgradeError, isBusy } from './errors';
import { LATEST_VERSION, type Migration, MIGRATIONS } from './migrations';
import { SCHEMA_STATEMENTS } from './schema';

/** The path that stands for a database in memory. */
export const IN_MEMORY = ':memory:';

const versionSchema = z.tuple([z.object({ user_version: z.coerce.number().int() })]);
const tablesSchema = z.array(z.object({ name: z.string() }));

/** Reads the version of a database, and refuses one from a newer version of the bot. */
async function versionOf(client: PrismaClient, path: string): Promise<number> {
  const version = versionSchema.parse(await client.$queryRawUnsafe('PRAGMA user_version'))[0].user_version;
  if (version > LATEST_VERSION) throw new DatabaseTooNewError(path, version, LATEST_VERSION);
  return version;
}

/** A database without messages is one that was not made yet. */
async function isNew(client: PrismaClient): Promise<boolean> {
  const rows = await client.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'messages'");
  return tablesSchema.parse(rows).length === 0;
}

/** Brings a database that is locked for writing up to date. */
async function migrate(client: PrismaClient, path: string, version: number): Promise<void> {
  const missing = (await isNew(client))
    ? []
    : MIGRATIONS.filter((migration: Migration): boolean => migration.version > version);
  const copy = missing.length && path !== IN_MEMORY ? await backUp(path, version) : undefined;

  const statements = [
    ...missing.flatMap((migration: Migration): readonly string[] => migration.statements),
    ...SCHEMA_STATEMENTS,
    // A pragma takes no parameters. SQLite undoes it with the rest.
    `PRAGMA user_version = ${LATEST_VERSION}`,
    'COMMIT',
  ];
  try {
    for (const statement of statements) await client.$executeRawUnsafe(statement);
  } catch (error) {
    if (!missing.length) throw error;
    // Nothing has changed, and a start that keeps failing beside a bot that writes would leave one more each time.
    if (copy?.further) rmSync(copy.path);
    // The upgrade itself is fine: another program is in the way, which is what the person has to be told.
    if (isBusy(error)) throw error;
    throw new DatabaseUpgradeError(path, copy?.further ? undefined : copy?.path, error);
  }
  for (const migration of missing) {
    console.info(`The database was brought to version ${migration.version}: ${migration.summary}.`);
  }
}

/**
 * Makes the tables of a new database, or brings those of an existing one up to date. An existing one is copied
 * before its first missing migration, and is changed completely or not at all. Of several processes that start at
 * the same moment one does it, and the others wait for it.
 *
 * @param client The connection, which nothing else uses yet. After an error it has to be closed: a transaction may
 * still be open on it, and closing it undoes that.
 * @param path The database file, or `:memory:`.
 * @returns Once the database has the latest version.
 */
export async function upgradeDatabase(client: PrismaClient, path: string): Promise<void> {
  if ((await versionOf(client, path)) === LATEST_VERSION) {
    // Each by itself: one that makes something asks for the write lock before it reads, and so waits for its turn.
    for (const statement of SCHEMA_STATEMENTS) await client.$executeRawUnsafe(statement);
    return;
  }
  // Prisma's own transactions take the write lock only at their first change, and fail when another process has
  // written since their first read.
  await client.$executeRawUnsafe('BEGIN IMMEDIATE');
  // Read again: whoever held the lock before may have done it all.
  await migrate(client, path, await versionOf(client, path));
}
