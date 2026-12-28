import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient, type Prisma } from '../generated/prisma/client';
import { serialQueue } from '../serialQueue';
import { DatabaseBusyError, isBusy } from './errors';
import { IN_MEMORY, upgradeDatabase } from './upgrade';

/** How long one bulk write may take before Prisma gives up on its transaction. */
const TRANSACTION_TIMEOUT_MS = 60_000;

/**
 * How long a start waits for another process that has the database locked, which may be copying and upgrading a
 * large one just now.
 */
const START_WAIT_MS = 5 * 60_000;

/** How long a query waits for another process later on. The whole bot stands still meanwhile. */
const QUERY_WAIT_MS = 5_000;

/**
 * The one connection to the database. Prisma's SQLite adapter lets a plain query slip into a transaction that is
 * open on the same connection, and be rolled back with it, so every use takes its turn here. The work passed in
 * must not call `run` or `transaction` again: it would wait for itself.
 *
 * The client is not handed out. The adapter's own lock only orders transactions among themselves, so one plain
 * query would lose data, and a transaction waiting behind a bulk write fails after Prisma's 2 seconds.
 */
export interface Database {
  /**
   * Runs `work` while nothing else of this process uses the database.
   *
   * @param work What to do with the connection.
   * @returns What `work` returns.
   */
  run<T>(work: (db: Prisma.TransactionClient) => Promise<T>): Promise<T>;
  /**
   * Like `run`, and all of it is written or none.
   *
   * @param work What to do inside the transaction.
   * @returns What `work` returns.
   */
  transaction<T>(work: (db: Prisma.TransactionClient) => Promise<T>): Promise<T>;
  /**
   * Waits for the work already asked for, then closes the connection.
   *
   * @returns Once the connection is closed.
   */
  close(): Promise<void>;
}

/** What switching to the write-ahead log needs of a connection. */
export interface SqlConnection {
  /**
   * Runs a statement that gives rows.
   *
   * @param statement The SQL.
   * @returns The rows.
   */
  $queryRawUnsafe(statement: string): Promise<unknown>;
  /**
   * Runs a statement that gives none.
   *
   * @param statement The SQL.
   * @returns How many rows it changed.
   */
  $executeRawUnsafe(statement: string): Promise<unknown>;
}

/**
 * Has SQLite keep changes in a write-ahead log. Two connections that switch to it at the same moment are in each
 * other's way, and SQLite then fails one of them at once instead of letting it wait.
 *
 * @param client The connection.
 * @param waitMs For how long it tries again while others are in the way.
 * @returns Once the log is in use. Rejects with what SQLite answered at last.
 */
export async function useWriteAheadLog(client: SqlConnection, waitMs: number): Promise<void> {
  const until = Date.now() + waitMs;
  for (;;) {
    try {
      await client.$queryRawUnsafe('PRAGMA journal_mode = WAL');
      return;
    } catch (error) {
      if (!isBusy(error) || Date.now() > until) throw error;
    }
    // Waits until the other one is done, which leaves nothing to switch.
    await client.$executeRawUnsafe('BEGIN IMMEDIATE');
    await client.$executeRawUnsafe('COMMIT');
  }
}

/**
 * Opens the database, creating the file and whatever it lacks. One from an older version of the bot is copied and
 * then brought up to date; one from a newer version is refused.
 *
 * @param path The database file, or `:memory:`.
 * @param startWaitMs How long to wait for another program that has the database locked.
 * @returns The open database. Rejects with a {@link DatabaseBusyError} when it stays locked for longer.
 */
export async function openDatabase(path: string, startWaitMs: number = START_WAIT_MS): Promise<Database> {
  if (path !== IN_MEMORY) mkdirSync(dirname(path), { recursive: true });
  const client = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: path, timeout: startWaitMs }) });

  try {
    // First, so that a database that is refused is left exactly as it was.
    await upgradeDatabase(client, path);
    await useWriteAheadLog(client, startWaitMs);
    await client.$executeRawUnsafe('PRAGMA synchronous = NORMAL');
    await client.$queryRawUnsafe(`PRAGMA busy_timeout = ${QUERY_WAIT_MS}`);
  } catch (error) {
    await client.$disconnect();
    throw isBusy(error) ? new DatabaseBusyError(path, error) : error;
  }

  const inTurn = serialQueue();

  return {
    run: <T>(work: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> => inTurn(() => work(client)),
    transaction: <T>(work: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
      inTurn(() => client.$transaction(work, { timeout: TRANSACTION_TIMEOUT_MS })),
    close: () => inTurn(() => client.$disconnect()),
  };
}
