import { openDatabase } from '../src/database';
import { MessageSearch, type SearchHit } from '../src/search/messageSearch';
import { MessageStore, type StoredMessage } from '../src/storage/messageStore';

/** The server of the test messages. */
export const GUILD = '900000000000000001';
/** A channel everyone can read. */
export const GENERAL = '900000000000000010';
/** A second channel. */
export const STAFF = '900000000000000011';

/**
 * How long a test waits for what a program does that it has started, in milliseconds: so long that only one that hangs
 * runs into it, and less than the whole test may take, so that it is said what was waited for.
 */
export const PATIENCE_MS = 60_000;

/**
 * A realistic snowflake, larger than Number.MAX_SAFE_INTEGER, ordered by `n`.
 *
 * @param n The position.
 * @returns The snowflake.
 */
export function id(n: number): string {
  return (1_100_000_000_000_000_000n + BigInt(n)).toString();
}

/**
 * A stored message.
 *
 * @param n Its position, which gives its id and time.
 * @param content Its text.
 * @param overrides Fields to set differently.
 * @returns The message.
 */
export function message(n: number, content: string, overrides: Partial<StoredMessage> = {}): StoredMessage {
  return {
    id: id(n),
    guildId: GUILD,
    channelId: GENERAL,
    authorId: '800000000000000001',
    authorName: 'alice',
    content,
    attachments: [],
    extraText: '',
    createdAt: Date.UTC(2026, 0, 1) + n * 60_000,
    editedAt: null,
    botExchange: false,
    ...overrides,
  };
}

/** A message store on its own database, with its search. */
export interface MemoryStore {
  /** The store on the database. */
  store: MessageStore;
  /** The search on the same database. */
  search: MessageSearch;
  /** Searches and gives back the contents of the hits, best first. */
  find: (query: string, channelIds?: string[], guildId?: string) => Promise<string[]>;
}

/**
 * Opens a store for one test.
 *
 * @param path The database file; in memory when left out.
 * @returns The store, its search and a shortcut to the found texts.
 */
export async function memoryStore(path: string = ':memory:'): Promise<MemoryStore> {
  const database = await openDatabase(path);
  const store = new MessageStore(database);
  const search = new MessageSearch(database);
  const find = async (query: string, channelIds: string[] = [GENERAL], guildId: string = GUILD): Promise<string[]> => {
    const hits = await search.search({ guildId, channelIds, query, limit: 10 });
    return hits.map((hit: SearchHit): string => hit.message.content);
  };
  return { store, search, find };
}
