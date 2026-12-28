import { randomUUID } from 'node:crypto';
import { closeSync, fsyncSync, openSync, readdirSync, readSync, renameSync, rmSync, statSync } from 'node:fs';
import { dirname, join, parse } from 'node:path';
import { PrismaBetterSqlite3 } from '@prisma/adapter-better-sqlite3';
import { PrismaClient } from '../generated/prisma/client';

/** Only the user the bot runs as may read and write a copy, however open the folder is. */
const OWNER_ONLY = 0o600;

/** How much of two copies is compared at a time, in bytes. */
const CHUNK_BYTES = 1 << 20;

/**
 * Where the header of a database file has its schema counter. SQLite may count on when it writes a copy, so that a copy
 * of a restored copy differs in it alone. Tables that did change differ in their SQL as well.
 */
const SCHEMA_COUNTER = { start: 40, end: 44 } as const;

/** The copy of a database as it is now. */
export interface Copy {
  /** Its file. */
  readonly path: string;
  /** Whether it was made just now although there were copies of the same version already. */
  readonly further: boolean;
}

/** Waits until what was written to a file is on the disk. */
function flush(path: string): void {
  const file = openSync(path, 'r+');
  try {
    fsyncSync(file);
  } finally {
    closeSync(file);
  }
}

/** Whether an earlier copy holds the same as a new one. A link to a file that is away holds nothing. */
function isSame(earlier: string, fresh: string): boolean {
  const { size } = statSync(fresh);
  if (statSync(earlier, { throwIfNoEntry: false })?.size !== size) return false;

  const files = [openSync(earlier, 'r')];
  try {
    files.push(openSync(fresh, 'r'));
    for (let at = 0; at < size; at += CHUNK_BYTES) {
      const [left, right] = files.map((file: number): Buffer => {
        const chunk = Buffer.alloc(Math.min(CHUNK_BYTES, size - at));
        readSync(file, chunk, 0, chunk.length, at);
        return at === 0 ? chunk.fill(0, SCHEMA_COUNTER.start, SCHEMA_COUNTER.end) : chunk;
      });
      if (!left || !right?.equals(left)) return false;
    }
    return true;
  } finally {
    files.forEach(closeSync);
  }
}

/**
 * Lists the copies of one version of a database by their numbers. The first has none in its name and counts as 1.
 * Everything with such a name is listed, so that the next number is free: with other capitals too, because the disks of
 * a Mac and of Windows do not tell those apart.
 */
function copiesOf(path: string, version: number): Map<number, string> {
  const { name, ext } = parse(path);
  const start = `${name}.v${version}-backup`.toLowerCase();
  const end = ext.toLowerCase();
  const folder = dirname(path);
  return new Map(
    readdirSync(folder).flatMap((file: string): [number, string][] => {
      const plain = file.toLowerCase();
      if (!plain.startsWith(start) || !plain.endsWith(end)) return [];
      const middle = file.slice(start.length, file.length - ext.length);
      const number = middle === '' ? '1' : /^-([1-9]\d*)$/.exec(middle)?.[1];
      return number === undefined ? [] : [[Number(number), join(folder, file)]];
    }),
  );
}

/** Removes the unfinished copies of starts that were killed. */
function clearUnfinished(path: string): void {
  const start = `${parse(path).name}.v`;
  const folder = dirname(path);
  for (const file of readdirSync(folder)) {
    if (!file.startsWith(start)) continue;
    // The files SQLite makes beside one are named after it.
    if (/^\d+-backup\.(?:[\da-f-]+\.)?partial\b/.test(file.slice(start.length))) rmSync(join(folder, file));
  }
}

/** Writes a database, with what is still in its write-ahead log, into a new file. */
async function writeCopy(path: string, target: string): Promise<void> {
  // SQLite writes into an empty file that is there, which then keeps these permissions.
  closeSync(openSync(target, 'wx', OWNER_ONLY));
  // SQLite does not copy on a connection that is inside a transaction, so this takes one of its own. It is never done
  // by reading the file: closing a file gives up all locks this process has on it, SQLite's too.
  const client = new PrismaClient({ adapter: new PrismaBetterSqlite3({ url: path }) });
  try {
    await client.$executeRaw`VACUUM INTO ${target}`;
  } finally {
    await client.$disconnect();
  }
  flush(target);
}

/**
 * Copies a database next to itself, unless one of the copies there holds exactly what it holds now.
 *
 * The caller holds the write lock of the database. So nothing is written that the copy would miss, no other start
 * makes a copy at the same time, and every unfinished one was left behind by a process that is gone.
 *
 * @param path The database file.
 * @param version The version it has.
 * @returns The copy.
 */
export async function backUp(path: string, version: number): Promise<Copy> {
  clearUnfinished(path);
  const { name, ext } = parse(path);
  const stem = join(dirname(path), `${name}.v${version}-backup`);
  // Written under a name of its own, so that a copy that was cut short is never taken for a whole one.
  const partial = `${stem}.${randomUUID()}.partial${ext}`;
  try {
    await writeCopy(path, partial);
    // The contents are compared, not the times: opening and closing a database changes its file too.
    const copies = copiesOf(path, version);
    const same = [...copies.values()].find((copy: string): boolean => isSame(copy, partial));
    if (same !== undefined) return { path: same, further: false };

    const number = Math.max(0, ...copies.keys()) + 1;
    const copy = `${stem}${number === 1 ? '' : `-${number}`}${ext}`;
    // Renaming would replace a file of that name. The write lock keeps the number free: no other start takes one now.
    renameSync(partial, copy);
    return { path: copy, further: copies.size > 0 };
  } finally {
    rmSync(partial, { force: true });
  }
}
