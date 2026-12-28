/** One change to the tables of databases that are in use already. */
export interface Migration {
  /** The version a database has once it ran. */
  readonly version: number;
  /** What it does, for the log. */
  readonly summary: string;
  /** The SQL, in the order it runs. */
  readonly statements: readonly string[];
}

/**
 * Every change since the first version of the database, oldest first, numbered 1, 2, 3 and so on. `PRAGMA user_version`
 * says how many of them a database has had. A new database gets none: `SCHEMA_STATEMENTS` make it as it is now.
 *
 * A migration is never edited once it was released. It spells out the tables as they were at its version, also
 * where `SCHEMA_STATEMENTS` say the same, because those move on and the databases it meets do not.
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    summary: 'who may use the bot is now kept as access entries',
    statements: [
      // The first databases have no such table: it came later, without a version of its own.
      `CREATE TABLE IF NOT EXISTS allowed_users (
        user_id TEXT PRIMARY KEY,
        level TEXT NOT NULL CHECK (level IN ('member', 'admin')),
        added_at INTEGER NOT NULL
      )`,
      `CREATE TABLE access_entries (
        subject_kind TEXT NOT NULL CHECK (subject_kind IN ('user', 'role')),
        subject_id TEXT NOT NULL,
        guild_id TEXT,
        level TEXT NOT NULL CHECK (level IN ('blocked', 'member', 'admin')),
        granted TEXT NOT NULL,
        withheld TEXT NOT NULL,
        daily_questions INTEGER,
        expires_at INTEGER,
        added_by TEXT,
        added_at INTEGER NOT NULL,
        PRIMARY KEY (subject_kind, subject_id)
      ) WITHOUT ROWID`,
      `INSERT INTO access_entries (subject_kind, subject_id, guild_id, level, granted, withheld, daily_questions,
        expires_at, added_by, added_at)
      SELECT 'user', user_id, NULL, level, '[]', '[]', NULL, NULL, NULL, added_at FROM allowed_users`,
      'DROP TABLE allowed_users',
    ],
  },
];

/** The version of a database that has had every migration. */
export const LATEST_VERSION: number = MIGRATIONS.at(-1)?.version ?? 0;
