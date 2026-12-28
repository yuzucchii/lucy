/**
 * The SQL that creates the database. Prisma cannot express FTS5 tables, triggers or generated columns, so the
 * bot creates them itself, and `prisma/schema.prisma` only describes what is made here. Every statement is
 * harmless on a database that already has the object, and leaves it as it is: what changes a table that databases
 * in use have already is a migration in `migrations.ts`.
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
  // Finds what someone wrote, or that they wrote nothing, without walking through all messages of the channels.
  'CREATE INDEX IF NOT EXISTS messages_by_author ON messages (author_id, id)',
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
  // What people and roles may do. The owner comes from the environment and is never stored here.
  `CREATE TABLE IF NOT EXISTS access_entries (
    subject_kind TEXT NOT NULL CHECK (subject_kind IN ('user', 'role')),
    subject_id TEXT NOT NULL,
    -- The server of a role. A person's entry holds in every server.
    guild_id TEXT,
    level TEXT NOT NULL CHECK (level IN ('blocked', 'member', 'admin')),
    -- JSON lists of the permissions added to those of the level and taken from them.
    granted TEXT NOT NULL,
    withheld TEXT NOT NULL,
    -- NULL: no limit.
    daily_questions INTEGER,
    -- NULL: for good.
    expires_at INTEGER,
    added_by TEXT,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (subject_kind, subject_id)
  ) WITHOUT ROWID`,
  // Who did what with the bot.
  `CREATE TABLE IF NOT EXISTS audit_events (
    id INTEGER PRIMARY KEY,
    at INTEGER NOT NULL,
    actor_id TEXT NOT NULL,
    action TEXT NOT NULL,
    subject TEXT NOT NULL,
    detail TEXT NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS audit_events_by_time ON audit_events (at)',
  // What each person used on each day, which is written as YYYY-MM-DD.
  `CREATE TABLE IF NOT EXISTS usage_days (
    user_id TEXT NOT NULL,
    day TEXT NOT NULL,
    questions INTEGER NOT NULL,
    prompt_tokens INTEGER NOT NULL,
    completion_tokens INTEGER NOT NULL,
    PRIMARY KEY (user_id, day)
  ) WITHOUT ROWID`,
  // Buttons carry the id of a reminder. AUTOINCREMENT never gives the id of a removed one to another.
  `CREATE TABLE IF NOT EXISTS reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    guild_id TEXT NOT NULL,
    channel_id TEXT NOT NULL,
    message_id TEXT,
    text TEXT NOT NULL,
    due_at INTEGER NOT NULL,
    -- Repeats are counted from it, so that the time of day and the day of the month never drift.
    first_due_at INTEGER NOT NULL,
    repeat TEXT NOT NULL CHECK (repeat IN ('none', 'daily', 'weekdays', 'weekly', 'monthly')),
    time_zone TEXT NOT NULL,
    private INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS reminders_by_due ON reminders (due_at)',
  'CREATE INDEX IF NOT EXISTS reminders_by_user ON reminders (user_id, due_at)',
  // What a server wrote down for the bot to know.
  `CREATE TABLE IF NOT EXISTS knowledge_notes (
    id INTEGER PRIMARY KEY,
    guild_id TEXT NOT NULL,
    title TEXT NOT NULL,
    text TEXT NOT NULL,
    author_id TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  'CREATE UNIQUE INDEX IF NOT EXISTS knowledge_notes_by_title ON knowledge_notes (guild_id, title COLLATE NOCASE)',
  // What people set for themselves.
  'CREATE TABLE IF NOT EXISTS person_settings (user_id TEXT NOT NULL PRIMARY KEY, time_zone TEXT NOT NULL)',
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
