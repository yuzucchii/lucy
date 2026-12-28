const HOUR_MS = 60 * 60_000;

/** How much is read to sum up what was said, and how far back. */
export const DIGEST_LIMITS = {
  /** Estimated tokens of the whole prompt of a summary. */
  promptTokens: 40_000,
  /** The most messages read from the store for one summary. So many never fit, however short they are. */
  messages: 4_000,
  /** With fewer new messages than this, links to them say more than a summary. */
  worthSummingUp: 5,
  /** Without a start of their own, someone is told of at least this long. */
  shortestMs: HOUR_MS,
  /** Without a start of their own, someone is told of at most this long. */
  longestMs: 7 * 24 * HOUR_MS,
  /**
   * The most channels loaded from Discord for one summary. Each goes on loading its older messages in the background,
   * and Discord slows down a bot that asks for too much at once.
   */
  loadedChannels: 10,
  /** Messages on each side of the one that is asked about. */
  around: 10,
} as const;
