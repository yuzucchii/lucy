import type { MessageStore, StoredMessage, SyncState } from '../storage/messageStore';

/** One answer of Discord's message list. */
export interface HistoryPage {
  /** Ids of every message Discord returned, including those with nothing to store. */
  ids: string[];
  /** The messages of the page that are worth storing. */
  messages: StoredMessage[];
}

/** Reads up to `limit` messages of a channel: the newest, or those next to a given one. */
export type FetchPage = (
  channelId: string,
  guildId: string,
  query: { limit: number; before?: string; after?: string },
) => Promise<HistoryPage>;

/** How a history read stands when it is answered. */
export interface SyncResult {
  /** False while older messages are still being read in the background. */
  complete: boolean;
}

const PAGE_SIZE = 100;

/**
 * Reads a channel's history into the store. The stretch already read is remembered, so messages are never
 * fetched twice: first whatever is newer than it, then older pages until the channel's first message.
 */
export class HistorySync {
  /** The reads that are under way, by channel. */
  private readonly running = new Map<string, Promise<SyncResult>>();
  /** Channels caught up in this gateway session: every newer message arrives as an event. */
  private readonly live = new Set<string>();
  /** Counts the gateway sessions, so that a read can tell that a new one began while it ran. */
  private session = 0;

  /**
   * @param store Where the messages go.
   * @param fetchPage Reads from Discord.
   * @param options How many older pages to read before answering, and where later failures go.
   */
  constructor(
    /** Where the messages and the position of each channel are kept. */
    private readonly store: MessageStore,
    /** Reads one page from Discord. */
    private readonly fetchPage: FetchPage,
    /** How far a caller waits, and who hears of a failure after it stopped waiting. */
    private readonly options: { foregroundPages: number; onBackgroundError: (channelId: string, error: unknown) => void },
  ) {}

  /**
   * A message arrived as an event and was stored, so it never has to be fetched.
   *
   * @param channelId The message's channel.
   * @param messageId The message.
   * @returns Once that is recorded.
   */
  async seen(channelId: string, messageId: string): Promise<void> {
    if (this.live.has(channelId)) await this.store.advanceNewest(channelId, messageId);
  }

  /**
   * The gateway started a new session: events may have been missed, so channels must catch up again.
   *
   * @returns Nothing.
   */
  newSession(): void {
    this.live.clear();
    this.session++;
  }

  /**
   * Resolves once the newest messages and the first older pages are stored; the rest continues afterwards.
   * Calls for a channel that is already being read share that run.
   *
   * @param channelId The channel.
   * @param guildId Its server.
   * @returns Whether the whole history is stored by now.
   */
  sync(channelId: string, guildId: string): Promise<SyncResult> {
    let ready = this.running.get(channelId);
    if (ready) return ready;

    ready = new Promise<SyncResult>((resolve: (result: SyncResult) => void, reject: (error: unknown) => void) => {
      let answered = false;
      const answer = (result: SyncResult): void => {
        answered = true;
        resolve(result);
      };
      this.read(channelId, guildId, (): void => answer({ complete: false }))
        // The run is taken off the list before anyone hears that it ended, so that a call made right then
        // starts a new one instead of joining this one.
        .finally((): boolean => this.running.delete(channelId))
        .then(
          (): void => answer({ complete: true }),
          (error: unknown): void => {
            if (answered) this.options.onBackgroundError(channelId, error);
            else reject(error);
          },
        );
    });
    this.running.set(channelId, ready);
    return ready;
  }

  /** Reads the newer and then the older messages, and calls `enoughForNow` once a caller need not wait longer. */
  private async read(channelId: string, guildId: string, enoughForNow: () => void): Promise<void> {
    const session = this.session;
    const load = async (query: { before?: string; after?: string }): Promise<string[]> => {
      const page = await this.fetchPage(channelId, guildId, { limit: PAGE_SIZE, ...query });
      await this.store.upsert(page.messages);
      return page.ids;
    };
    // Only the changed parts are written: `seen` may move the newest id while an older page is loading.
    const update = (change: Partial<SyncState>): Promise<void> => this.store.updateSync(channelId, change);

    let olderPages = 0;
    const known = await this.store.getSync(channelId);
    if (!known) {
      const ids = await load({});
      if (!ids.length) return;
      await this.store.saveSync(channelId, {
        newestId: newest(ids),
        oldestId: oldest(ids),
        reachedStart: ids.length < PAGE_SIZE,
      });
      olderPages++;
    } else if (!this.live.has(channelId)) {
      let after = known.newestId;
      let fetched: number;
      do {
        const ids = await load({ after });
        fetched = ids.length;
        if (fetched) {
          after = newest(ids);
          await update({ newestId: after });
        }
      } while (fetched === PAGE_SIZE);
    }
    if (session === this.session) this.live.add(channelId);

    let state = await this.store.getSync(channelId);
    while (state && !state.reachedStart) {
      if (olderPages >= this.options.foregroundPages) enoughForNow();
      const ids = await load({ before: state.oldestId });
      await update({ oldestId: ids.length ? oldest(ids) : state.oldestId, reachedStart: ids.length < PAGE_SIZE });
      olderPages++;
      state = await this.store.getSync(channelId);
    }
  }
}

function newest(ids: string[]): string {
  return ids.reduce((a: string, b: string): string => (BigInt(a) > BigInt(b) ? a : b));
}

function oldest(ids: string[]): string {
  return ids.reduce((a: string, b: string): string => (BigInt(a) < BigInt(b) ? a : b));
}
