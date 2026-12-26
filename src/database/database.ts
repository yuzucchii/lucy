import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient, type Prisma } from '../generated/prisma/client';
import { SCHEMA_STATEMENTS } from './schema';

/** How long one bulk write may take before Prisma gives up on its transaction. */
const TRANSACTION_TIMEOUT_MS = 60_000;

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

/**
 * Opens the database, creating the file and whatever it lacks.
 *
 * @param path The database file, or `:memory:`.
 * @returns The open database.
 */
export async function openDatabase(path: string): Promise<Database> {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const client = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: path }) });

  await client.$queryRawUnsafe('PRAGMA journal_mode = WAL');
  await client.$executeRawUnsafe('PRAGMA synchronous = NORMAL');
  for (const statement of SCHEMA_STATEMENTS) await client.$executeRawUnsafe(statement);

  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(work: () => Promise<T>): Promise<T> => {
    const result = queue.then(work);
    // The caller gets a failure through `result`; the next in line starts either way.
    queue = result.catch(() => undefined);
    return result;
  };

  return {
    run: <T>(work: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> => inTurn(() => work(client)),
    transaction: <T>(work: (db: Prisma.TransactionClient) => Promise<T>): Promise<T> =>
      inTurn(() => client.$transaction(work, { timeout: TRANSACTION_TIMEOUT_MS })),
    close: () => inTurn(() => client.$disconnect()),
  };
}
