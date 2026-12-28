import type { FileText } from '../../files/fileReader';
import type { StoredMessage } from '../../storage/messageStore';
import { cutEnd, estimateTokens } from '../tokens';
import type { MessageWriter } from './messages';
import { describeFile } from './sections';

/** The share of the space for the history that the latest messages get before search results do. */
const RECENT_SHARE = 0.35;
/** The most of the space that files take when they have to be cut anyway: the history gets the rest. */
const CUT_FILES_SHARE = 0.8;
/** The most of the space that is kept free for files while the messages replied to are chosen. */
const RESERVED_FOR_FILES = 0.5;

/** What a file takes in the prompt. */
function fileCost(file: FileText): number {
  return estimateTokens(describeFile(file)) + 1;
}

/** What files take in the prompt together. */
function costOf(files: readonly FileText[]): number {
  return files.reduce((sum: number, file: FileText): number => sum + fileCost(file), 0);
}

/**
 * Says how much is kept free for files, so that a long chain of replies does not leave them without room.
 *
 * @param files The files.
 * @param tokens The space there is.
 * @returns What they need, but no more than half of the space.
 */
export function reservedFor(files: readonly FileText[], tokens: number): number {
  return Math.min(costOf(files), Math.max(0, Math.floor(tokens * RESERVED_FOR_FILES)));
}

/** Files that fit, and the space that is left. */
export interface FittedFiles {
  /** The files, in the order in which they were given. */
  readonly files: readonly FileText[];
  /** What is left of the space. */
  readonly left: number;
}

/**
 * Cuts files so that all of them fit. Those that fit together stay whole.
 *
 * @param files The files.
 * @param tokens The space there is.
 * @returns The files, a longer one with its start only, and the space that is left.
 */
export function fitFiles(files: readonly FileText[], tokens: number): FittedFiles {
  const whole = costOf(files);
  if (whole <= tokens) return { files, left: tokens - whole };
  const fitted = new Map<FileText, FileText>();
  let space = Math.floor(tokens * CUT_FILES_SHARE);
  let waiting = files.length;
  // The smallest first: what one leaves of its part goes to the larger ones.
  for (const file of files.toSorted((a: FileText, b: FileText): number => a.text.length - b.text.length)) {
    const part = Math.floor(space / waiting);
    const asStart = (text: string): FileText => ({ ...file, text, cut: true });
    const fits =
      fileCost(file) <= part ? file : asStart(cutEnd(file.text, part, (text: string): number => fileCost(asStart(text))));
    fitted.set(file, fits);
    space -= fileCost(fits);
    waiting -= 1;
  }
  const cut = files.map((file: FileText): FileText => fitted.get(file) ?? file);
  return { files: cut, left: tokens - costOf(cut) };
}

/**
 * Chooses the messages a question replies to: the nearest are needed most, and without a gap.
 *
 * @param chain The messages, oldest first.
 * @param tokens The space there is.
 * @param cost What a message takes.
 * @returns The end of the chain, as much as fits.
 */
export function chooseReplies(
  chain: readonly StoredMessage[],
  tokens: number,
  cost: MessageWriter['cost'],
): readonly StoredMessage[] {
  let left = tokens;
  let from = chain.length;
  for (const message of chain.toReversed()) {
    left -= cost(message);
    if (left < 0) break;
    from -= 1;
  }
  return chain.slice(from);
}

/** What there is of the history, and the space for it. */
export interface HistoryOffer {
  /** The latest messages of the channel, oldest first. */
  readonly recent: readonly StoredMessage[];
  /** What a search found, best match first. */
  readonly searchHits: readonly StoredMessage[];
  /** The space there is. */
  readonly tokens: number;
  /** What a message takes. */
  readonly cost: MessageWriter['cost'];
}

/** The messages of the history that go into the prompt, each once. */
export interface ChosenHistory {
  /** The latest messages without a gap between them. */
  readonly latest: readonly StoredMessage[];
  /** The other messages that a search found. */
  readonly found: readonly StoredMessage[];
}

/**
 * Chooses messages of the history: some of the latest, then the best of what a search found, then more of the latest.
 *
 * @param offer What there is, and the space for it.
 * @returns The messages, in no order.
 */
export function chooseHistory({ recent, searchHits, tokens, cost }: HistoryOffer): ChosenHistory {
  let left = tokens;
  const found = new Map<string, StoredMessage>();
  const latest = new Map<string, StoredMessage>();
  const newestFirst = recent.toReversed();
  /** Goes on with the latest messages, up to the first that does not fit: a gap would tell another story. */
  const goBack = (room: number): void => {
    let space = room;
    for (const message of newestFirst.slice(latest.size)) {
      const tokensOf = found.has(message.id) ? 0 : cost(message);
      if (tokensOf > space) return;
      space -= tokensOf;
      left -= tokensOf;
      found.delete(message.id);
      latest.set(message.id, message);
    }
  };

  goBack(Math.floor(left * RECENT_SHARE));
  for (const message of searchHits) {
    if (found.has(message.id) || latest.has(message.id)) continue;
    const tokensOf = cost(message);
    if (tokensOf > left) continue;
    left -= tokensOf;
    found.set(message.id, message);
  }
  goBack(left);
  return { latest: [...latest.values()], found: [...found.values()] };
}
