/**
 * The SQL that creates the database. Prisma cannot express FTS5 tables, triggers or generated columns, so the
 * bot creates them itself, and `prisma/schema.prisma` only describes what is made here. Every statement is
 * harmless on a database that already has the object: an existing database is never altered.
 */
export const SCHEMA_STATEMENTS: readonly string[] = [
  // Message ids are Discord snowflakes. As the INTEGER PRIMARY KEY they order every table and index by time.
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
  // Distinct words, used to correct typos. The vocabulary grows far more slowly than the messages.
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
  // The stretch of a channel's history that has been read without gaps.
  `CREATE TABLE IF NOT EXISTS channel_sync (
    channel_id TEXT PRIMARY KEY,
    newest_id TEXT NOT NULL,
    oldest_id TEXT NOT NULL,
    reached_start INTEGER NOT NULL
  )`,
  // Ids of deleted messages, so that a history page fetched before the deletion cannot bring one back.
  'CREATE TABLE IF NOT EXISTS deleted_messages (id INTEGER PRIMARY KEY)',
  // Malachite agents the bot started for its owner.
  'CREATE TABLE IF NOT EXISTS spawned_agents (name TEXT PRIMARY KEY, started_at INTEGER NOT NULL)',
  // The Discord channel `/spawned` made for an agent, and the last of its replies posted there.
  `CREATE TABLE IF NOT EXISTS agent_channels (
    channel_id TEXT PRIMARY KEY,
    guild_id TEXT NOT NULL,
    agent_name TEXT NOT NULL,
    last_message_id TEXT,
    UNIQUE (guild_id, agent_name)
  )`,
  // The channel `/init` made in a server, where the bot answers without a mention.
  'CREATE TABLE IF NOT EXISTS lucy_channels (guild_id TEXT PRIMARY KEY, channel_id TEXT NOT NULL UNIQUE)',
  // What slash commands a server was last given, and when the bot joined it then.
  `CREATE TABLE IF NOT EXISTS command_registrations (
    guild_id TEXT PRIMARY KEY,
    digest TEXT NOT NULL,
    joined_at INTEGER NOT NULL
  )`,
  // Who besides the owner may use the bot. The owner comes from the environment and is never stored here.
  `CREATE TABLE IF NOT EXISTS allowed_users (
    user_id TEXT PRIMARY KEY,
    level TEXT NOT NULL CHECK (level IN ('member', 'admin')),
    added_at INTEGER NOT NULL
  )`,
  // Which people have a profile file. What a profile says is in the file alone.
  `CREATE TABLE IF NOT EXISTS profiles (
    user_id TEXT PRIMARY KEY,
    updated_at INTEGER NOT NULL,
    detail_count INTEGER NOT NULL
  )`,
  // People who had their profile deleted: none is made of them again.
  'CREATE TABLE IF NOT EXISTS profile_opt_outs (user_id TEXT PRIMARY KEY, opted_out_at INTEGER NOT NULL)',
  // The last message of a channel that profiles have been made from.
  'CREATE TABLE IF NOT EXISTS profile_cursors (channel_id TEXT PRIMARY KEY, message_id INTEGER NOT NULL)',
];
