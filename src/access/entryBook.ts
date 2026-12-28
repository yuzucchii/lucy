import type { Database } from '../database';
import type { Prisma } from '../generated/prisma/client';
import {
  type AccessEntry,
  getAccessEntries,
  removeAccessEntry,
  saveAccessEntry,
  type SubjectKind,
} from '../models/accessEntry';
import { type ExpiryListener, ExpiryTimer } from './expiryTimer';

function keyOf(kind: SubjectKind, id: string): string {
  return `${kind}:${id}`;
}

/** Puts an entry in the place of whatever a map holds under its key, or takes that away. */
function put(entries: Map<string, AccessEntry>, key: string, entry: AccessEntry | undefined): void {
  if (entry) entries.set(key, entry);
  else entries.delete(key);
}

/**
 * The entries of the access list, in memory and in the database. A change counts in memory at once, and one that has
 * run out is not given any more from the millisecond it ends.
 */
export class EntryBook {
  /** The entries that count, by whom they are about. */
  private readonly entries: Map<string, AccessEntry>;
  /** The latest change of each entry, by whom it is about. */
  private readonly latest = new Map<string, symbol>();
  /** Notices when one runs out. */
  private readonly expiry: ExpiryTimer;

  /**
   * @param database Where the entries are kept.
   * @param stored The entries as the database has them, by whom they are about.
   * @param now The clock, in milliseconds.
   */
  private constructor(
    /** Where the entries are kept. */
    private readonly database: Database,
    /** The entries as the database has them, by whom they are about. */
    private readonly stored: Map<string, AccessEntry>,
    /** The clock, in milliseconds. */
    private readonly now: () => number,
  ) {
    this.entries = new Map(stored);
    this.expiry = new ExpiryTimer((): Iterable<AccessEntry> => this.entries.values(), now);
  }

  /**
   * Reads the entries.
   *
   * @param database The open database.
   * @param now The clock, in milliseconds.
   * @returns The book.
   */
  static async open(database: Database, now: () => number): Promise<EntryBook> {
    const entries = await database.run((db: Prisma.TransactionClient) => getAccessEntries(db));
    const byKey = entries.map((entry: AccessEntry): [string, AccessEntry] => [
      keyOf(entry.subjectKind, entry.subjectId),
      entry,
    ]);
    return new EntryBook(database, new Map(byKey), now);
  }

  /**
   * Finds the entry of a person or a role.
   *
   * @param kind Whether it is a person or a role.
   * @param id Its Discord snowflake.
   * @returns The entry, or undefined when there is none or it has run out.
   */
  find(kind: SubjectKind, id: string): AccessEntry | undefined {
    const entry = this.entries.get(keyOf(kind, id));
    return entry && this.isInForce(entry) ? entry : undefined;
  }

  /**
   * Gives every entry that has not run out.
   *
   * @returns The entries.
   */
  all(): AccessEntry[] {
    return [...this.entries.values()].filter((entry: AccessEntry): boolean => this.isInForce(entry));
  }

  /**
   * Names the roles of a server that have an entry, also one that has run out: it is still in the database.
   *
   * @param guildId The server.
   * @returns The ids of the roles.
   */
  rolesOf(guildId: string): string[] {
    return [...this.entries.values()]
      .filter((entry: AccessEntry): boolean => entry.subjectKind === 'role' && entry.guildId === guildId)
      .map(({ subjectId }: AccessEntry): string => subjectId);
  }

  /**
   * Puts an entry in the place of the one its person or role has.
   *
   * @param entry The entry.
   * @returns Once it is stored.
   */
  async save(entry: AccessEntry): Promise<void> {
    await this.change(keyOf(entry.subjectKind, entry.subjectId), entry, (db: Prisma.TransactionClient) =>
      saveAccessEntry(db, entry),
    );
  }

  /**
   * Removes the entry of a person or a role.
   *
   * @param kind Whether it is a person or a role.
   * @param id Its Discord snowflake.
   * @returns Once it is gone from the database too.
   */
  async remove(kind: SubjectKind, id: string): Promise<void> {
    await this.change(keyOf(kind, id), undefined, (db: Prisma.TransactionClient) =>
      removeAccessEntry(db, { subjectKind: kind, subjectId: id }),
    );
  }

  /**
   * Has someone told when entries have run out, once {@link EntryBook.start} was called.
   *
   * @param listener Whom to tell.
   * @returns Nothing.
   */
  onExpired(listener: ExpiryListener): void {
    this.expiry.onExpired(listener);
  }

  /** Begins to watch for entries that run out. */
  start(): void {
    this.expiry.start();
  }

  /** Ends the watching. */
  stop(): void {
    this.expiry.stop();
  }

  private isInForce({ expiresAt }: AccessEntry): boolean {
    return expiresAt === null || this.now() < expiresAt;
  }

  /**
   * Lets a change count at once, also while the database is busy, and stores it. When it cannot be stored, what is
   * stored counts again, so that the failure somebody is told of is true.
   */
  private async change(
    key: string,
    entry: AccessEntry | undefined,
    write: (db: Prisma.TransactionClient) => Promise<unknown>,
  ): Promise<void> {
    const change = Symbol(key);
    this.latest.set(key, change);
    put(this.entries, key, entry);
    this.expiry.wind();
    try {
      await this.database.run(write);
      put(this.stored, key, entry);
    } catch (error) {
      // A later change of the same entry has the last word, also when it says the same.
      if (this.latest.get(key) === change) put(this.entries, key, this.stored.get(key));
      this.expiry.wind();
      throw error;
    }
  }
}
