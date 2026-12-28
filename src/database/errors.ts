import { z } from 'zod';

/** A database could not be brought up to date. Nothing in it has changed. */
export class DatabaseUpgradeError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'DatabaseUpgradeError';

  /**
   * Reports the failed upgrade.
   *
   * @param path The database file.
   * @param copy The copy of it that is kept; undefined when there is none of this state, as for one in memory.
   * @param cause What went wrong.
   */
  constructor(path: string, copy: string | undefined, cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    const kept = copy === undefined ? '' : ` A copy from before is in ${copy}.`;
    super(`The database ${path} could not be brought up to date, and nothing in it has changed.${kept} ${reason}`, {
      cause,
    });
  }
}

/** A database was written by a newer version of the bot than this one. */
export class DatabaseTooNewError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'DatabaseTooNewError';

  /**
   * Reports the database this version cannot read.
   *
   * @param path The database file.
   * @param version The version it has.
   * @param latest The latest version this code knows.
   */
  constructor(path: string, version: number, latest: number) {
    super(
      `A newer version of the bot wrote the database ${path}: it has version ${version}, and this bot knows versions ` +
        `up to ${latest}. Start the newer version of the bot again.`,
    );
  }
}

/** Another program kept a database locked for longer than a start waits. */
export class DatabaseBusyError extends Error {
  /** Tells this error apart in logs and messages. */
  override readonly name = 'DatabaseBusyError';

  /**
   * Reports the locked database.
   *
   * @param path The database file.
   * @param cause What SQLite answered at last.
   */
  constructor(path: string, cause: unknown) {
    super(
      `Another program keeps the database ${path} locked. Stop whatever else uses it, such as an older version of ` +
        'the bot, and start the bot again.',
      { cause },
    );
  }
}

/** How Prisma reports that another connection has the lock. */
const busySchema = z.object({
  meta: z.object({
    driverAdapterError: z.object({ cause: z.object({ originalCode: z.string().startsWith('SQLITE_BUSY') }) }),
  }),
});

/**
 * Says whether a query failed because another connection has the lock.
 *
 * @param error What the query threw.
 * @returns Whether it did.
 */
export function isBusy(error: unknown): boolean {
  return busySchema.safeParse(error).success;
}
