import { Refusal } from '../refusal';
import type { MessageStore } from '../storage/messageStore';
import { idAt, timeOf } from '../storage/snowflake';
import { parsePast } from '../time/past';
import { DIGEST_LIMITS } from './limits';

/** From when on messages are new. */
export interface Start {
  /** The moment, in milliseconds since 1970. */
  readonly at: number;
  /** Messages with a higher id are new. */
  readonly afterId: string;
  /** What whoever typed the time should know about how it was read. */
  readonly note?: string;
}

/**
 * Makes a start of a moment. What was written at that very moment is new.
 *
 * @param at The moment, in milliseconds since 1970.
 * @param note What to tell about it, if anything.
 * @returns The start.
 */
export function startAt(at: number, note?: string): Start {
  const first = BigInt(idAt(at));
  return { at, afterId: (first > 0n ? first - 1n : first).toString(), note };
}

/**
 * Makes a start of a message, which is the first new one.
 *
 * @param messageId The message.
 * @returns The start.
 */
export function startWith(messageId: string): Start {
  return { at: timeOf(messageId), afterId: (BigInt(messageId) - 1n).toString() };
}

/**
 * Reads since when someone wants to know what was said.
 *
 * @param typed What they typed, such as `3h`, `yesterday` or `monday`.
 * @param now The time it is, in milliseconds since 1970.
 * @param zone The time zone in which they mean it.
 * @returns The start. Rejects a text that names no moment in the past with a {@link Refusal} that says what works.
 */
export function readStart(typed: string, now: number, zone: string): Start {
  const moment = parsePast(typed, { now, zone });
  if ('problem' in moment) throw new Refusal(moment.problem);
  return startAt(moment.at, moment.note);
}

/**
 * Gives the earliest start of someone who names none.
 *
 * @param now The time it is, in milliseconds since 1970.
 * @returns The start.
 */
export function earliestStart(now: number): Start {
  return startAt(now - DIGEST_LIMITS.longestMs);
}

/**
 * Finds the start of someone who names none: they were last there when they wrote something themselves. Whoever wrote
 * just now is told of the last hour, and whoever was away for long, or never wrote, of the last week.
 *
 * @param store The stored messages.
 * @param channelIds The channels they want to know about.
 * @param userId Who they are.
 * @param now The time it is, in milliseconds since 1970.
 * @returns The start.
 */
export async function startOf(
  store: Pick<MessageStore, 'latestOf'>,
  channelIds: readonly string[],
  userId: string,
  now: number,
): Promise<Start> {
  const own = await store.latestOf({ channelIds, authorId: userId });
  const earliest = earliestStart(now);
  if (!own || own.createdAt <= earliest.at) return earliest;
  const latest = startAt(now - DIGEST_LIMITS.shortestMs);
  return own.createdAt >= latest.at ? latest : { at: own.createdAt, afterId: own.id };
}
