import { inTime } from '../inTime';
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

/** How a channel's history stands when an answer is built from it. */
export interface SyncResult {
  /** Whether the latest messages are stored. False when Discord did not send them in time. */
  latest: boolean;
  /** Whether everything is stored. False while older messages are still being read in the background. */
  complete: boolean;
}

/** How long a channel's history is waited for, and who hears of what goes wrong later. */
export interface HistoryOptions {
  /** The longest that a caller waits, in milliseconds. */
  waitMs: number;
  /** Told of a read that failed when nobody was waiting for it any more. */
  onBackgroundError: (channelId: string, error: unknown) => void;
}

/** Someone who waits for a channel to be read. */
interface Waiter {
  /** Fires when they wait no longer. */
  readonly signal: AbortSignal | undefined;
}

/**
 * The reading of a channel, from when somebody wants it until everything is stored. When a new gateway session begins
 * meanwhile another read takes over, and whoever waits goes on waiting for that one.
 */
interface Run {
  /** The channel's server. */
  readonly guildId: string;
  /** When the read of this session began, in milliseconds. */
  began: number;
  /** Whether the latest messages of this session are stored. */
  hasLatest: boolean;
  /** Fulfilled once they are. */
  latest: PromiseWithResolvers<void>;
  /** Fulfilled once everything is stored. Rejects when the read fails. */
  readonly ended: PromiseWithResolvers<true>;
  /** Those who wait for it. */
  readonly waiting: Set<Waiter>;
}

const PAGE_SIZE = 100;

/**
 * Reads a channel's history into the store: the latest messages first, because they are what is being talked about,
 * then those between them and what was read before, then older ones down to the channel's first message. The stretch
 * that has no gap is recorded page by page. A bot that was stopped goes on from there, so nothing is ever left out, and
 * what is stored is fetched again only as part of the latest page or where the gap meets it.
 */
export class HistorySync {
  /** The reads that are under way, by channel. */
  private readonly running = new Map<string, Run>();
  /** Channels caught up in this gateway session: every newer message arrives as an event. */
  private readonly live = new Set<string>();
  /** Counts the gateway sessions, so that a read can tell that a new one began while it ran. */
  private session = 0;

  /**
   * @param store Where the messages go.
   * @param fetchPage Reads from Discord.
   * @param options How long a caller waits, and where later failures go.
   */
  constructor(
    /** Where the messages and the position of each channel are kept. */
    private readonly store: MessageStore,
    /** Reads one page from Discord. */
    private readonly fetchPage: FetchPage,
    /** How long a caller waits, and who hears of a failure after that. */
    private readonly options: HistoryOptions,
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
   * The gateway started a new session: events may have been missed, so channels must catch up again. Those that are
   * being read do so at once, before anything older is read of them, and whoever waits for them waits for that.
   *
   * @returns Nothing.
   */
  newSession(): void {
    this.live.clear();
    this.session++;
    for (const [channelId, run] of this.running) {
      run.began = performance.now();
      if (run.hasLatest) {
        run.hasLatest = false;
        run.latest = Promise.withResolvers();
      }
      void this.follow(channelId, run);
    }
  }

  /**
   * Has a channel read, and waits a while for it: at first for older messages too, and once these are read in the
   * background for the latest ones alone. Calls for a channel that is already being read share that read.
   *
   * @param channelId The channel.
   * @param guildId Its server.
   * @param signal Fires when the caller wants it no more. The read goes on, because others may wait for it.
   * @returns What is stored by now. Rejects when the read fails before that, and with the signal's reason once that has
   *   fired. A failure that no caller hears of goes to {@link HistoryOptions.onBackgroundError}.
   */
  async sync(channelId: string, guildId: string, signal?: AbortSignal): Promise<SyncResult> {
    const { waitMs } = this.options;
    const asked = performance.now();
    const run = this.running.get(channelId) ?? this.begin(channelId, guildId);
    const waiter: Waiter = { signal };
    run.waiting.add(waiter);
    try {
      await inTime(Promise.race([run.latest.promise, run.ended.promise]), waitMs, { signal });
      // Counted from the start of the read: whoever asks while a long history is loading does not wait for it again.
      const left = Math.min(asked, run.began) + waitMs - performance.now();
      const complete = run.hasLatest && left > 0 && (await inTime(run.ended.promise, left, { signal })) === true;
      // Looked up last: a new session that began meanwhile can have missed messages.
      return { latest: run.hasLatest, complete };
    } finally {
      run.waiting.delete(waiter);
    }
  }

  /** Begins to read a channel that is not being read. */
  private begin(channelId: string, guildId: string): Run {
    const run: Run = {
      guildId,
      began: performance.now(),
      hasLatest: false,
      latest: Promise.withResolvers(),
      ended: Promise.withResolvers(),
      waiting: new Set(),
    };
    run.ended.promise.catch((error: unknown): void => {
      // Who has stopped counts no more, though they may be leaving only now.
      const isHeard = [...run.waiting].some(({ signal }: Waiter): boolean => !signal?.aborted);
      if (!isHeard) this.options.onBackgroundError(channelId, error);
    });
    this.running.set(channelId, run);
    void this.follow(channelId, run);
    return run;
  }

  /** Reads a channel and tells those who wait how that ended, unless a new session has begun and another read with it. */
  private async follow(channelId: string, run: Run): Promise<void> {
    const { session } = this;
    try {
      await this.read(channelId, run);
      if (session !== this.session) return;
      // Taken off the list before anyone hears that it ended, so that a call made right then starts a new one.
      this.running.delete(channelId);
      run.ended.resolve(true);
    } catch (error) {
      if (session !== this.session) {
        this.options.onBackgroundError(channelId, error);
        return;
      }
      this.running.delete(channelId);
      run.ended.reject(error);
    }
  }

  /**
   * Reads the latest messages, then what lies between them and those known, then what is older. It ends early when a new
   * session begins meanwhile, because another read has taken over then.
   */
  private async read(channelId: string, run: Run): Promise<void> {
    const { store, session } = this;
    const latestStored = (): void => {
      run.hasLatest = true;
      run.latest.resolve();
    };
    /** Stores a page and gives its ids, or nothing once a new session has begun. */
    const load = async (query: { before?: string; after?: string } = {}): Promise<string[] | undefined> => {
      const page = await this.fetchPage(channelId, run.guildId, { limit: PAGE_SIZE, ...query });
      await store.upsert(page.messages);
      return session === this.session ? page.ids : undefined;
    };
    // Only the changed parts are written: `seen` may move the newest id while an older page is loading.
    const update = (change: Partial<SyncState>): Promise<void> => store.updateSync(channelId, change);

    const known = await store.getSync(channelId);
    if (!known || !this.live.has(channelId)) {
      const top = await load();
      if (!top) return;
      latestStored();
      if (known) {
        // From below, so that what is recorded has no gap at any moment, wherever this is stopped.
        let { newestId } = known;
        while (top.length && isOlder(newestId, oldest(top))) {
          const between = await load({ after: newestId });
          if (!between) return;
          // Everything after it has been deleted meanwhile.
          if (!between.length) break;
          newestId = newest(between);
          await update({ newestId });
        }
        await update({ newestId: newest([newestId, ...top]) });
      } else if (top.length) {
        const reachedStart = top.length < PAGE_SIZE;
        await store.saveSync(channelId, { newestId: newest(top), oldestId: oldest(top), reachedStart });
      }
      if (session !== this.session) return;
      this.live.add(channelId);
    }
    latestStored();

    let state = await store.getSync(channelId);
    while (state && !state.reachedStart) {
      const ids = await load({ before: state.oldestId });
      if (!ids) return;
      await update({ oldestId: oldest([state.oldestId, ...ids]), reachedStart: ids.length < PAGE_SIZE });
      state = await store.getSync(channelId);
    }
  }
}

function isOlder(id: string, other: string): boolean {
  return BigInt(id) < BigInt(other);
}

function newest(ids: string[]): string {
  return ids.reduce((a: string, b: string): string => (isOlder(a, b) ? b : a));
}

function oldest(ids: string[]): string {
  return ids.reduce((a: string, b: string): string => (isOlder(b, a) ? b : a));
}
