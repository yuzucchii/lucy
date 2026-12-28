import { DatabaseSync } from 'node:sqlite';

/**
 * The statements that made a database before it had versions, exactly as the bot ran them then. They are never
 * brought up to date: databases in use were made by these.
 */
const VERSION_0_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    author_id TEXT NOT NULL,
    author_name TEXT NOT NULL,
    content TEXT NOT NULL,
    attachments TEXT NOT NULL,
    extra_text TEXT NOT NULL,
    search_text TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    edited_at INTEGER,
    bot_exchange INTEGER NOT NULL,
    -- Indexed with the words, so that a search never walks through matches of channels it may not return.
    scope TEXT GENERATED ALWAYS AS ('g' || guild_id || ' c' || channel_id) VIRTUAL
  )`,
  'CREATE INDEX IF NOT EXISTS messages_by_channel ON messages (channel_id, id)',
  `CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5 (
    search_text,
    scope,
    content = 'messages',
    content_rowid = 'id',
    tokenize = "unicode61 remove_diacritics 0 categories 'L* M* N* Co'"
  )`,
  `CREATE TRIGGER IF NOT EXISTS messages_fts_insert AFTER INSERT ON messages BEGIN
    INSERT INTO messages_fts (rowid, search_text, scope) VALUES (new.id, new.search_text, new.scope);
  END`,
  `CREATE TRIGGER IF NOT EXISTS messages_fts_delete AFTER DELETE ON messages BEGIN
    INSERT INTO messages_fts (messages_fts, rowid, search_text, scope)
    VALUES ('delete', old.id, old.search_text, old.scope);
  END`,
  `CREATE TRIGGER IF NOT EXISTS messages_fts_update AFTER UPDATE OF search_text ON messages BEGIN
    INSERT INTO messages_fts (messages_fts, rowid, search_text, scope)
    VALUES ('delete', old.id, old.search_text, old.scope);
    INSERT INTO messages_fts (rowid, search_text, scope) VALUES (new.id, new.search_text, new.scope);
  END`,
  'CREATE TABLE IF NOT EXISTS vocab (id INTEGER PRIMARY KEY, word TEXT NOT NULL UNIQUE)',
  `CREATE TABLE IF NOT EXISTS vocab_deletes (
    variant TEXT NOT NULL,
    word_id INTEGER NOT NULL,
    PRIMARY KEY (variant, word_id)
  ) WITHOUT ROWID`,
  "CREATE VIRTUAL TABLE IF NOT EXISTS vocab_fts USING fts5 (word, content = 'vocab', content_rowid = 'id', tokenize = 'trigram')",
  `CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    thread_parent_id TEXT,
    private_thread INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS channels_by_guild ON channels (guild_id)',
  `CREATE TABLE IF NOT EXISTS channel_sync (
    channel_id TEXT PRIMARY KEY,
    newest_id TEXT NOT NULL,
    oldest_id TEXT NOT NULL,
    reached_start INTEGER NOT NULL
  )`,
  'CREATE TABLE IF NOT EXISTS deleted_messages (id INTEGER PRIMARY KEY)',
  'CREATE TABLE IF NOT EXISTS spawned_agents (name TEXT PRIMARY KEY, started_at INTEGER NOT NULL)',
];

/** The tables that came later, still before there were versions. */
const LATER_STATEMENTS: readonly string[] = [
  `CREATE TABLE IF NOT EXISTS agent_channels (
    channel_id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    agent_name TEXT NOT NULL,
    last_message_id TEXT,
    UNIQUE (guild_id, agent_name)
  )`,
  'CREATE TABLE IF NOT EXISTS lucy_channels (guild_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL UNIQUE)',
  `CREATE TABLE IF NOT EXISTS command_registrations (
    guild_id TEXT PRIMARY KEY,
    digest TEXT NOT NULL,
    joined_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS allowed_users (
    user_id TEXT PRIMARY KEY,
    level TEXT NOT NULL CHECK (level IN ('member', 'admin')),
    added_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS profiles (
    user_id TEXT PRIMARY KEY,
    updated_at INTEGER NOT NULL,
    detail_count INTEGER NOT NULL
  )`,
  'CREATE TABLE IF NOT EXISTS profile_opt_outs (user_id TEXT PRIMARY KEY, opted_out_at INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS profile_cursors (channel_id TEXT PRIMARY KEY, message_id INTEGER NOT NULL)',
];

/** What an old database is to hold. */
export interface OldDatabase {
  /** Whether it already has access levels, profiles, agent and lucy channels and command registration. */
  readonly laterTables: boolean;
  /** SQL that fills it. */
  readonly rows: string;
}

/**
 * Makes a database file as a version of the bot from before there were database versions left it.
 *
 * @param path The file to make.
 * @param content Which tables it has, and its rows.
 */
export function makeOldDatabase(path: string, { laterTables, rows }: OldDatabase): void {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA journal_mode = WAL');
    for (const statement of VERSION_0_STATEMENTS) db.exec(statement);
    if (laterTables) for (const statement of LATER_STATEMENTS) db.exec(statement);
    db.exec(rows);
  } finally {
    db.close();
  }
}

/**
 * Reads a database file without the bot's own code.
 *
 * @param path The file.
 * @param query The SQL to read with.
 * @returns The rows, with every whole number as a bigint.
 */
export function readRows(path: string, query: string): unknown[] {
  const db = new DatabaseSync(path);
  try {
    const statement = db.prepare(query);
    // Ids of messages do not fit a JavaScript number.
    statement.setReadBigInts(true);
    return statement.all();
  } finally {
    db.close();
  }
}
