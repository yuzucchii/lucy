import { inTime } from '../inTime';
import { Refusal } from '../refusal';

/** How long each part of the status may take, so that the whole of it is there within Discord's three seconds. */
export const PART_MS = 2_000;

/** What came of reading a part: what it says, or that it did not come in time or failed. */
export type Part<T> = { readonly kind: 'read'; readonly value: T } | { readonly kind: 'late' | 'failed' };

/** Told, for the log, why a part could not be read. */
export type OnUnread = (message: string, error: unknown) => void;

/**
 * Reads one part of the status. Whatever goes wrong with it stays with it: the log is told, and the others go on.
 *
 * @param name What it is about, for the log.
 * @param read Reads it. When that takes longer than {@link PART_MS}, what comes of it is dropped.
 * @param onUnread Told why it could not be read.
 * @returns What came of it. It never rejects.
 */
export async function readPart<T>(name: string, read: () => Promise<T>, onUnread: OnUnread): Promise<Part<T>> {
  const message = `Could not read ${name} for /status:`;
  const value = async (): Promise<Part<T>> => ({ kind: 'read', value: await read() });
  try {
    const part = await inTime(value(), PART_MS);
    if (part) return part;
    onUnread(message, `No answer within ${PART_MS / 1000} seconds.`);
    return { kind: 'late' };
  } catch (error) {
    // Only the words of a refusal are sure to name no address; what caused it may.
    onUnread(message, error instanceof Refusal ? error.message : error);
    return { kind: 'failed' };
  }
}
