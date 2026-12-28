import { type ChildProcess, execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, type MockInstance, test, vi } from 'vitest';
import { z } from 'zod';
import { AccessList } from '../src/access';
import { type Database, LATEST_VERSION, type Migration, MIGRATIONS, openDatabase } from '../src/database';
import { useWriteAheadLog } from '../src/database/database';
import { DatabaseBusyError } from '../src/database/errors';
import type { Prisma } from '../src/generated/prisma/client';
import {
  getAccessEntries,
  getLatestSpawnedAgents,
  getGuildLucyChannel,
  recordSpawnedAgent,
  type SpawnedAgent,
} from '../src/models';
import { makeAccessEntry } from './factories/accessEntry';
import { makeOldDatabase, readRows } from './factories/oldDatabase';
import { GENERAL, GUILD, id, memoryStore } from './helpers';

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

const ALICE = '800000000000000001';
const BOB = '800000000000000002';
const OWNER = '800000000000000003';
const LUCY = '900000000000000020';

/** Two messages and a deleted one, as SQL. */
const MESSAGES = `
  INSERT INTO messages (id, guild_id, channel_id, author_id, author_name, content, attachments, extra_text,
    search_text, created_at, edited_at, bot_exchange)
  VALUES
    (${id(1)}, '${GUILD}', '${GENERAL}', '${ALICE}', 'alice', 'The lighthouse is lit.', '[]', '',
      'alice the lighthouse is lit', 1767225660000, NULL, 0),
    (${id(2)}, '${GUILD}', '${GENERAL}', '${BOB}', 'bob', 'Pineapple on pizza?', '[]', '',
      'bob pineapple on pizza', 1767225720000, 1767225730000, 1);
  INSERT INTO deleted_messages (id) VALUES (${id(3)});
  INSERT INTO spawned_agents (name, started_at) VALUES ('kid', 1);`;

/** What a server with people on its list had stored. */
const ROWS = `${MESSAGES}
  INSERT INTO allowed_users (user_id, level, added_at) VALUES
    ('${BOB}', 'admin', 1767225600002), ('${ALICE}', 'member', 1767225600001);
  INSERT INTO lucy_channels (guild_id, channel_id) VALUES ('${GUILD}', '${LUCY}');`;

const ENTRIES = [
  makeAccessEntry({ subjectId: ALICE, level: 'member', addedAt: 1_767_225_600_001 }),
  makeAccessEntry({ subjectId: BOB, level: 'admin', addedAt: 1_767_225_600_002 }),
];

const namesSchema = z.array(z.object({ name: z.string() }));

const tablesIn = (path: string): string[] =>
  namesSchema
    .parse(readRows(path, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"))
    .map(({ name }: { name: string }): string => name);

const versionOf = (path: string): unknown => readRows(path, 'PRAGMA user_version');

/** Everything a database holds and how it is built, to compare before with after. */
function contentOf(path: string): Record<string, unknown> {
  const rows = tablesIn(path).map((table: string): [string, unknown] => {
    return [table, readRows(path, `SELECT * FROM "${table}"`)];
  });
  // Without the page numbers: a copy is packed anew, which moves the tables inside the file.
  const schema = readRows(path, 'SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY name');
  return { version: versionOf(path), schema, ...Object.fromEntries(rows) };
}

/** A program that writes to a database as an old bot does, and is killed before it closes it. */
const KILLED_WRITER = `
  const { DatabaseSync } = require('node:sqlite');
  new DatabaseSync(process.argv[1]).exec(process.argv[2]);
  process.kill(process.pid, 'SIGKILL');`;

/** A program that is in the middle of writing when it says so, and done half a second later. */
const SLOW_WRITER = `
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(process.argv[1]);
  db.exec('BEGIN IMMEDIATE; ' + process.argv[2]);
  process.send('writing', () => process.disconnect());
  setTimeout(() => { db.exec('COMMIT'); db.close(); }, 500);`;

/** A program that runs statements on a database, says so, and keeps its locks until it is let go. */
const HOLDER = `
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(process.argv[1]);
  db.exec(process.argv[2]);
  process.on('disconnect', () => db.close());
  process.send('holding');`;

/** A program that opens and closes each database it is told of, and says how that went. */
const BOT = `
  const { openDatabase } = require(process.argv[1]);
  process.on('message', async (path) => {
    try {
      await (await openDatabase(path)).close();
      process.send('opened');
    } catch (error) {
      process.send(String(error));
    }
  });
  process.send('ready');`;

/** The next thing a program says. */
async function answerOf(program: ChildProcess): Promise<string> {
  return z.tuple([z.string()]).rest(z.unknown()).parse(await once(program, 'message'))[0];
}

/**
 * Has another process change a database. It must be another one: two copies of SQLite in the same process do not see
 * each other's locks.
 */
function runOldBot(path: string, statements: string): void {
  const { signal, stderr } = spawnSync(process.execPath, ['-e', KILLED_WRITER, path, statements], { encoding: 'utf8' });
  expect([signal, stderr]).toEqual(['SIGKILL', '']);
}

/** Starts another process that is changing a database once this returns. */
async function startWriting(path: string, statements: string): Promise<ChildProcess> {
  const program = spawn(process.execPath, ['-e', SLOW_WRITER, path, statements], {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  expect(await answerOf(program)).toBe('writing');
  return program;
}

/** Has another process lock a database until what this returns is called. */
async function hold(path: string, statements: string): Promise<() => Promise<void>> {
  const program = spawn(process.execPath, ['-e', HOLDER, path, statements], {
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
  });
  expect(await answerOf(program)).toBe('holding');
  return async (): Promise<void> => {
    const ended = once(program, 'exit');
    program.disconnect();
    await ended;
  };
}

/** How long a start waits in the tests in which the other program does not let go. */
const SHORT_WAIT_MS = 100;

describe('a database from before there were versions', () => {
  let folder: string;
  let path: string;
  let copy: string;
  let second: string;
  let info: MockInstance<typeof console.info>;

  /** The copies in the folder, unfinished ones too. */
  const backups = (): string[] =>
    readdirSync(folder)
      .filter((name: string): boolean => name.includes('backup'))
      .sort();

  /** Opens the database and closes it again. */
  const openOnce = async (): Promise<void> => (await openDatabase(path)).close();

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'upgrade-'));
    path = join(folder, 'chatbot.db');
    copy = join(folder, 'chatbot.v0-backup.db');
    second = join(folder, 'chatbot.v0-backup-2.db');
    info = vi.spyOn(console, 'info').mockReturnValue();
  });
  afterEach(() => {
    info.mockRestore();
  });

  test('keeps every person with their level, every message and every channel', async () => {
    makeOldDatabase(path, { laterTables: true, rows: ROWS });

    const { store, find } = await memoryStore(path);
    expect((await store.get(id(2)))?.editedAt).toBe(1_767_225_730_000);
    expect(await find('lighthouse')).toEqual(['The lighthouse is lit.']);
    expect(await find('pineapple')).toEqual(['Pineapple on pizza?']);
    await store.close();

    const database = await openDatabase(path);
    expect(await database.run(getAccessEntries)).toEqual(ENTRIES);
    const access = await AccessList.open(database, OWNER);
    expect([access.levelOf(ALICE), access.levelOf(BOB), access.levelOf(OWNER)]).toEqual(['member', 'admin', 'owner']);
    expect(
      await database.run((db: Prisma.TransactionClient) => getGuildLucyChannel(db, { guildId: GUILD })),
    ).toMatchObject({ channelId: LUCY });
    await database.close();

    expect(versionOf(path)).toEqual([{ user_version: 1n }]);
    expect(tablesIn(path)).not.toContain('allowed_users');
    expect(readRows(path, 'SELECT id FROM deleted_messages')).toHaveLength(1);
    expect(info.mock.calls).toEqual([[expect.stringContaining('version 1')]]);
  });

  test('is copied as it was before anything changes', async () => {
    makeOldDatabase(path, { laterTables: true, rows: ROWS });
    const before = contentOf(path);

    await openOnce();

    expect(contentOf(copy)).toEqual(before);
    expect(readdirSync(folder).filter((name: string): boolean => name.includes('partial'))).toEqual([]);
  });

  test('is copied into a file only the user of the bot can read, however open the folder is', async () => {
    makeOldDatabase(path, { laterTables: true, rows: ROWS });
    chmodSync(folder, 0o755);
    chmodSync(path, 0o600);

    await openOnce();

    expect(statSync(copy).mode & 0o777).toBe(0o600);
  });

  test('is not copied over a copy that is there, and is brought up to date all the same', async () => {
    makeOldDatabase(path, { laterTables: true, rows: ROWS });
    const before = contentOf(path);
    writeFileSync(copy, 'an earlier copy');

    await openOnce();

    expect(readFileSync(copy, 'utf8')).toBe('an earlier copy');
    // That one does not hold what the database held, so it is copied beside it.
    expect(contentOf(second)).toEqual(before);
    expect(versionOf(path)).toEqual([{ user_version: 1n }]);
  });

  test('is copied again after someone went back to the old version for a while', async () => {
    makeOldDatabase(path, { laterTables: true, rows: ROWS });
    await openOnce();
    const first = readFileSync(copy);
    copyFileSync(copy, path);
    // The old bot is killed, so that what it wrote is in the write-ahead log only.
    runOldBot(path, "PRAGMA journal_mode = WAL; INSERT INTO spawned_agents VALUES ('of those weeks', 2);");
    expect(statSync(`${path}-wal`).size).toBeGreaterThan(0);

    await openOnce();

    expect(readFileSync(copy).equals(first)).toBe(true);
    expect(readRows(second, 'SELECT name FROM spawned_agents ORDER BY name')).toEqual([
      { name: 'kid' },
      { name: 'of those weeks' },
    ]);
  });

  test('is not copied again when a copy holds the same, as after a start that was killed', async () => {
    makeOldDatabase(path, { laterTables: true, rows: ROWS });
    copyFileSync(path, join(folder, 'before.db'));
    await openOnce();
    copyFileSync(join(folder, 'before.db'), path);

    await openOnce();

    expect(backups()).toEqual(['chatbot.v0-backup.db']);
  });

  test('is not copied again after it was restored from a copy', async () => {
    makeOldDatabase(path, { laterTables: true, rows: ROWS });
    await openOnce();
    copyFileSync(copy, path);

    await openOnce();

    expect(backups()).toEqual(['chatbot.v0-backup.db']);
    expect(versionOf(path)).toEqual([{ user_version: BigInt(LATEST_VERSION) }]);
  });

  test('is copied beside a link to a copy on a disk that is away', async () => {
    makeOldDatabase(path, { laterTables: true, rows: ROWS });
    const before = contentOf(path);
    symlinkSync(join(folder, 'away', 'copy.db'), copy);

    await openOnce();

    expect(contentOf(second)).toEqual(before);
    expect(backups()).toEqual(['chatbot.v0-backup-2.db', 'chatbot.v0-backup.db']);
  });

  test('is copied anew when an earlier copy was cut short', async () => {
    makeOldDatabase(path, { laterTables: true, rows: ROWS });
    writeFileSync(join(folder, 'chatbot.v0-backup.partial.db'), 'half a cop');
    const unfinished = join(folder, 'chatbot.v0-backup.0b8f5c1e-6a35-4f0e-9d0c-3c1f3f0a7f11.partial.db');
    writeFileSync(unfinished, 'half a cop');
    writeFileSync(`${unfinished}-journal`, '');

    await openOnce();

    expect(readRows(copy, 'SELECT user_id FROM allowed_users')).toHaveLength(2);
    expect(existsSync(join(folder, 'chatbot.v0-backup.partial.db'))).toBe(false);
    expect(backups()).toEqual(['chatbot.v0-backup.db']);
  });

  test('does not change when it is opened again', async () => {
    makeOldDatabase(path, { laterTables: true, rows: ROWS });
    await openOnce();
    const once = contentOf(path);
    const bytes = readFileSync(path);
    const files = readdirSync(folder);
    info.mockClear();

    await openOnce();

    expect(readFileSync(path).equals(bytes)).toBe(true);
    expect(contentOf(path)).toEqual(once);
    expect(readdirSync(folder)).toEqual(files);
    expect(info).not.toHaveBeenCalled();
  });

  test('gets the tables of access levels and profiles too when it is older than those', async () => {
    makeOldDatabase(path, { laterTables: false, rows: MESSAGES });

    const { store, find } = await memoryStore(path);
    expect(await find('lighthouse')).toEqual(['The lighthouse is lit.']);
    await store.close();

    const fresh = join(folder, 'fresh.db');
    await (await openDatabase(fresh)).close();
    expect(tablesIn(path)).toEqual(tablesIn(fresh));
    expect(readRows(path, 'SELECT * FROM access_entries')).toEqual([]);
    expect(readRows(path, 'SELECT * FROM spawned_agents')).toEqual([{ name: 'kid', started_at: 1n }]);
  });

  test('has the same tables afterwards as a new one', async () => {
    makeOldDatabase(path, { laterTables: true, rows: ROWS });
    await openOnce();
    const fresh = join(folder, 'fresh.db');
    await (await openDatabase(fresh)).close();

    for (const table of tablesIn(fresh)) {
      const columns = `SELECT * FROM pragma_table_xinfo('${table}')`;
      expect(readRows(path, columns), table).toEqual(readRows(fresh, columns));
    }
    const indexes = "SELECT name, tbl_name FROM sqlite_master WHERE type IN ('index', 'trigger') ORDER BY name";
    expect(readRows(path, indexes)).toEqual(readRows(fresh, indexes));
  });

  test('stays as it was when a migration fails, and the error names the copy', async () => {
    // A row the old table takes and the new one does not: it fails after the new table was made.
    const broken = `${ROWS} INSERT INTO allowed_users (user_id, level, added_at) VALUES (NULL, 'member', 1);`;
    makeOldDatabase(path, { laterTables: true, rows: broken });
    const before = contentOf(path);

    await expect(openDatabase(path)).rejects.toThrow(copy);
    // The copy is kept, and the next start fails in the same way.
    await expect(openDatabase(path)).rejects.toThrow('nothing in it has changed');

    expect(contentOf(path)).toEqual(before);
    expect(contentOf(copy)).toEqual(before);
    expect(backups()).toEqual(['chatbot.v0-backup.db']);
    expect(info).not.toHaveBeenCalled();
  });

  test('does not leave one more copy at each start that fails while an old bot goes on writing', async () => {
    const broken = `${ROWS} INSERT INTO allowed_users (user_id, level, added_at) VALUES (NULL, 'member', 1);`;
    makeOldDatabase(path, { laterTables: true, rows: broken });

    for (const name of ['first', 'second', 'third']) {
      await expect(openDatabase(path)).rejects.toThrow('nothing in it has changed');
      runOldBot(path, `INSERT INTO spawned_agents VALUES ('${name}', 2);`);
    }
    await expect(openDatabase(path)).rejects.not.toThrow('A copy from before');

    expect(backups()).toEqual(['chatbot.v0-backup.db']);
    expect(readRows(path, 'SELECT name FROM spawned_agents')).toHaveLength(4);
  });

  test('is upgraded once an old bot that still writes is done, and the copy has what that wrote', async () => {
    makeOldDatabase(path, { laterTables: true, rows: ROWS });
    const oldBot = await startWriting(path, "INSERT INTO spawned_agents VALUES ('at the last moment', 2);");
    const ended = once(oldBot, 'exit');

    await openOnce();
    await ended;

    expect(readRows(copy, 'SELECT name FROM spawned_agents')).toHaveLength(2);
    expect(readRows(path, 'SELECT name FROM spawned_agents')).toHaveLength(2);
    expect(versionOf(path)).toEqual([{ user_version: BigInt(LATEST_VERSION) }]);
  });
});

describe('a database that another program does not let go', () => {
  // Each test has its path to itself: one that ran out of time goes on, and must not open the database of the next.
  const newPath = (): string => join(mkdtempSync(join(tmpdir(), 'busy-')), 'chatbot.db');

  test('stops the start with an error that says so', async () => {
    const path = newPath();
    await (await openDatabase(path)).close();
    // Something is missing, so that the start has to write.
    const letGo = await hold(path, 'DROP INDEX messages_by_author; BEGIN IMMEDIATE;');

    await expect(openDatabase(path, SHORT_WAIT_MS)).rejects.toThrow(DatabaseBusyError);
    await letGo();

    await (await openDatabase(path, SHORT_WAIT_MS)).close();
  });

  test.each([
    { title: 'the first copy is kept', earlier: undefined, files: ['chatbot.db', 'chatbot.v0-backup.db'] },
    {
      title: 'a further copy is removed',
      earlier: 'an earlier copy',
      files: ['chatbot.db', 'chatbot.v0-backup.db'],
    },
  ])('is reported as locked at the end of an upgrade too, and $title', async ({ earlier, files }) => {
    const path = newPath();
    const folder = dirname(path);
    // Without a write-ahead log, someone who reads is in the way only once the changes go into the file.
    makeOldDatabase(path, { laterTables: true, rows: `${ROWS} PRAGMA journal_mode = DELETE;` });
    const before = contentOf(path);
    const copy = join(folder, 'chatbot.v0-backup.db');
    if (earlier !== undefined) writeFileSync(copy, earlier);
    const letGo = await hold(path, 'BEGIN; SELECT * FROM messages;');

    await expect(openDatabase(path, SHORT_WAIT_MS)).rejects.toThrow(DatabaseBusyError);
    await letGo();

    expect(readdirSync(folder).sort()).toEqual(files);
    expect(contentOf(path)).toEqual(before);
    if (earlier === undefined) expect(contentOf(copy)).toEqual(before);
    else expect(readFileSync(copy, 'utf8')).toBe(earlier);
  });

  test('is waited for only briefly once the bot runs', async () => {
    const path = newPath();
    const database = await openDatabase(path);
    const rows = await database.run((db: Prisma.TransactionClient) => db.$queryRawUnsafe('PRAGMA busy_timeout'));
    await database.close();

    expect(z.tuple([z.object({ timeout: z.coerce.number() })]).parse(rows)).toEqual([{ timeout: 5000 }]);
  });
});

describe('switching to the write-ahead log', () => {
  const SWITCH = 'PRAGMA journal_mode = WAL';
  /** How Prisma reports that another connection has the lock. */
  const BUSY = Object.assign(new Error('database is locked'), {
    meta: { driverAdapterError: { cause: { originalCode: 'SQLITE_BUSY' } } },
  });

  /** A connection whose attempts to switch fail with these errors, one after the other, and what it was asked to do. */
  function connection(failures: Error[]): { asked: string[]; client: Parameters<typeof useWriteAheadLog>[0] } {
    const asked: string[] = [];
    const client = {
      $queryRawUnsafe: (statement: string): Promise<unknown> => {
        asked.push(statement);
        const failure = failures.shift();
        return failure ? Promise.reject(failure) : Promise.resolve([]);
      },
      $executeRawUnsafe: (statement: string): Promise<unknown> => {
        asked.push(statement);
        return Promise.resolve(0);
      },
    };
    return { asked, client };
  }

  test('waits for its turn when another connection is in the way, and then tries again', async () => {
    const { asked, client } = connection([BUSY]);

    await useWriteAheadLog(client, 60_000);

    expect(asked).toEqual([SWITCH, 'BEGIN IMMEDIATE', 'COMMIT', SWITCH]);
  });

  test('gives up when the others are in the way for longer than it waits', async () => {
    const { asked, client } = connection([BUSY, BUSY]);

    await expect(useWriteAheadLog(client, -1)).rejects.toBe(BUSY);

    expect(asked).toEqual([SWITCH]);
  });

  test('does not try again after any other error', async () => {
    const broken = new Error('disk I/O error');
    const { asked, client } = connection([broken]);

    await expect(useWriteAheadLog(client, 60_000)).rejects.toBe(broken);

    expect(asked).toEqual([SWITCH]);
  });
});

describe('a database that several processes open at the same moment', () => {
  /** How many bots start, and how often. */
  const BOTS = 3;
  const ROUNDS = 15;
  let folder: string;
  let bots: ChildProcess[];

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), 'processes-'));
    const root = resolve(__dirname, '..');
    execFileSync(join(root, 'node_modules/.bin/tsc'), ['-p', join(root, 'tsconfig.json'), '--outDir', folder]);
    symlinkSync(join(root, 'node_modules'), join(folder, 'node_modules'));
    bots = Array.from({ length: BOTS }, (): ChildProcess => {
      return spawn(process.execPath, ['-e', BOT, join(folder, 'database')], {
        stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      });
    });
    await Promise.all(bots.map(answerOf));
  });
  afterAll(() => {
    for (const bot of bots) bot.disconnect();
  });

  test.each([
    { title: 'an old one', rows: ROWS, backups: ['chatbot.v0-backup.db'] },
    // SQLite keeps a copy without a write-ahead log, and switching to one is a race of its own.
    {
      title: 'an old one restored from a copy',
      rows: `${ROWS} PRAGMA journal_mode = DELETE;`,
      backups: ['chatbot.v0-backup.db'],
    },
    { title: 'one that is not there yet', rows: undefined, backups: [] },
  ])('opens for all of them: $title', async ({ rows, backups }) => {
    for (let round = 0; round < ROUNDS; round++) {
      const path = join(mkdtempSync(join(folder, 'round-')), 'chatbot.db');
      if (rows !== undefined) makeOldDatabase(path, { laterTables: true, rows });

      const answers = bots.map(answerOf);
      for (const bot of bots) bot.send(path);
      expect(await Promise.all(answers)).toEqual(bots.map((): string => 'opened'));

      expect(versionOf(path)).toEqual([{ user_version: BigInt(LATEST_VERSION) }]);
      expect(readRows(path, 'PRAGMA journal_mode')).toEqual([{ journal_mode: 'wal' }]);
      const files = readdirSync(join(path, '..'));
      expect(files.filter((name: string): boolean => name.includes('backup'))).toEqual(backups);
    }
  });
});

describe('the version of a database', () => {
  let path: string;

  beforeEach(() => {
    path = join(mkdtempSync(join(tmpdir(), 'version-')), 'chatbot.db');
  });

  test('is the latest at once for a new one, which is not copied', async () => {
    const info = vi.spyOn(console, 'info').mockReturnValue();
    await (await openDatabase(path)).close();

    expect(versionOf(path)).toEqual([{ user_version: BigInt(LATEST_VERSION) }]);
    expect(readdirSync(join(path, '..')).filter((name: string): boolean => name.includes('backup'))).toEqual([]);
    expect(info).not.toHaveBeenCalled();
    info.mockRestore();
  });

  test('stops the start when a newer version of the bot wrote it, and nothing changes', async () => {
    makeOldDatabase(path, { laterTables: true, rows: `${ROWS} PRAGMA user_version = ${LATEST_VERSION + 1};` });
    const bytes = readFileSync(path);

    await expect(openDatabase(path)).rejects.toThrow('A newer version of the bot wrote the database');

    expect(readFileSync(path).equals(bytes)).toBe(true);
    expect(readdirSync(join(path, '..')).filter((name: string): boolean => name.includes('backup'))).toEqual([]);
  });

  test('counts the migrations, which are numbered from 1 without gaps', () => {
    const versions = MIGRATIONS.map((migration: Migration): number => migration.version);
    expect(versions).toEqual(MIGRATIONS.map((_: Migration, index: number): number => index + 1));
    expect(LATEST_VERSION).toBe(MIGRATIONS.length);
  });
});

describe('an index', () => {
  /** Every index but those inside the search tables, with its table, whether it is unique, and its columns. */
  const INDEXES = `
    SELECT t.name AS "table", i.name, i."unique" AS is_unique, (
      SELECT group_concat(c.name || CASE c.coll WHEN 'BINARY' THEN '' ELSE ' ' || c.coll END, ', ' ORDER BY c.seqno)
      FROM pragma_index_xinfo(i.name) AS c WHERE c.key
    ) AS columns
    FROM pragma_table_list AS t JOIN pragma_index_list(t.name) AS i
    WHERE t.schema = 'main' AND t.type = 'table' ORDER BY t.name, i.name`;
  const indexesSchema = z.array(
    z.object({ table: z.string(), name: z.string(), is_unique: z.bigint(), columns: z.string() }),
  );
  let path: string;

  /** The indexes as lines: those that come with a key of the table by the table alone. */
  const indexesOf = (): string[] =>
    indexesSchema
      .parse(readRows(path, INDEXES))
      .map(({ table, name, is_unique, columns }: z.infer<typeof indexesSchema>[number]): string =>
        name.startsWith('sqlite_autoindex_')
          ? `key of ${table} (${columns})`
          : `${is_unique ? 'unique ' : ''}${name} on ${table} (${columns})`,
      );

  beforeEach(() => {
    path = join(mkdtempSync(join(tmpdir(), 'indexes-')), 'chatbot.db');
  });

  test('is there for every read that needs one', async () => {
    await (await openDatabase(path)).close();

    expect(indexesOf()).toEqual([
      'key of access_entries (subject_kind, subject_id)',
      'key of agent_channels (channel_id)',
      'key of agent_channels (guild_id, agent_name)',
      'audit_events_by_time on audit_events (at)',
      'key of channel_sync (channel_id)',
      'channels_by_guild on channels (guild_id)',
      'key of channels (id)',
      'key of command_registrations (guild_id)',
      'unique knowledge_notes_by_title on knowledge_notes (guild_id, title NOCASE)',
      'key of lucy_channels (guild_id)',
      'key of lucy_channels (channel_id)',
      'messages_by_author on messages (author_id, id)',
      'messages_by_channel on messages (channel_id, id)',
      'key of person_settings (user_id)',
      'key of profile_cursors (channel_id)',
      'key of profile_opt_outs (user_id)',
      'key of profiles (user_id)',
      'reminders_by_due on reminders (due_at)',
      'reminders_by_user on reminders (user_id, due_at)',
      'key of spawned_agents (name)',
      'key of usage_days (user_id, day)',
      'key of vocab (word)',
      'key of vocab_deletes (variant, word_id)',
    ]);
  });

  test('that a database of the latest version lacks is added at the next start, also while another process writes', async () => {
    await (await openDatabase(path)).close();
    const all = indexesOf();
    runOldBot(path, 'DROP INDEX messages_by_author;');
    expect(indexesOf()).not.toEqual(all);
    const writer = await startWriting(path, "INSERT INTO spawned_agents VALUES ('beside', 1);");
    const ended = once(writer, 'exit');

    await (await openDatabase(path)).close();
    await ended;

    expect(indexesOf()).toEqual(all);
    expect(readRows(path, 'SELECT name FROM spawned_agents')).toEqual([{ name: 'beside' }]);
  });
});

describe('the tables', () => {
  let database: Database;

  beforeEach(async () => {
    database = await openDatabase(':memory:');
  });
  afterEach(() => database.close());

  test.each([
    "INSERT INTO access_entries VALUES ('channel', '1', NULL, 'member', '[]', '[]', NULL, NULL, NULL, 1)",
    "INSERT INTO access_entries VALUES ('user', '1', NULL, 'owner', '[]', '[]', NULL, NULL, NULL, 1)",
    "INSERT INTO reminders VALUES (1, '1', '1', '1', NULL, 'x', 1, 1, 'hourly', 'UTC', 0, 1)",
    "INSERT INTO reminders VALUES (1, '1', '1', '1', NULL, NULL, 1, 1, 'none', 'UTC', 0, 1)",
    "INSERT INTO person_settings VALUES (NULL, 'UTC')",
  ])('refuse %s', async (statement) => {
    await expect(
      database.run((db: Prisma.TransactionClient) => db.$executeRawUnsafe(statement)),
    ).rejects.toThrow('constraint');
  });
});
