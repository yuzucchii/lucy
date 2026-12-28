import { z } from 'zod';
import { Refusal } from '../refusal';

/** How long the loading of one file may take. */
export const LOAD_MS = 15_000;

/** One megabyte, as Discord counts its limits. */
export const MB = 1024 * 1024;

/** How much of a file is looked at to find out what it is. */
export const HEAD_BYTES = 4_096;

/** Where Discord keeps files as they were sent. */
const FILE_HOST = 'cdn.discordapp.com';
/** Where Discord gives out the same files in other sizes. */
const MEDIA_HOST = 'media.discordapp.net';

const NOT_AT_DISCORD = 'it is not a file that Discord keeps.';

/** The statuses that say that a file is gone, or that its address has run out. */
const GONE_STATUSES: ReadonlySet<number> = new Set([403, 404, 410]);

/** Accepts the address of a file at Discord. Anything else could be a place in the host's own network. */
const addressSchema = z
  .url({ protocol: /^https$/ })
  .transform((address: string): URL => new URL(address))
  .refine(
    ({ hostname, port, username, password }: URL): boolean =>
      (hostname === FILE_HOST || hostname === MEDIA_HOST) && !port && !username && !password,
  );

/** A file that Discord did not give, or not in time. Its `cause` says more, for the log, when there is one. */
export class NotLoaded extends Refusal {}

/** How a file is loaded. */
export interface DownloadOptions {
  /** Fetches it. */
  readonly fetch: typeof fetch;
  /** Ends the loading when it fires: the promise then rejects with its reason. */
  readonly signal: AbortSignal;
  /**
   * Told the first {@link HEAD_BYTES} of the file, or all of it when it is shorter, as soon as they are there. Gives the
   * most bytes the file may have, or throws a {@link Refusal} when the rest is of no use. No more is taken from Discord
   * until it has said so.
   */
  readonly limitOf: (head: Uint8Array) => number | Promise<number>;
}

/** Reads the address of a file, and refuses one that is not at Discord. */
function addressOf(url: string): URL {
  const { data } = addressSchema.safeParse(url);
  if (!data) throw new Refusal(NOT_AT_DISCORD);
  return data;
}

/**
 * Gives the address under which Discord makes a picture smaller.
 *
 * @param url Where the picture is.
 * @param width The width it is to have, in pixels.
 * @param height The height it is to have, in pixels.
 * @returns The address. Throws a {@link Refusal} when the picture is not at Discord.
 */
export function resizedAddress(url: string, width: number, height: number): string {
  const address = addressOf(url);
  address.hostname = MEDIA_HOST;
  address.searchParams.set('width', String(width));
  address.searchParams.set('height', String(height));
  address.searchParams.set('format', 'webp');
  return address.href;
}

/** Reads a body as it arrives, and leaves it as soon as it is known to be too long. */
async function wholeOf(
  body: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  limitOf: DownloadOptions['limitOf'],
): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let size = 0;
  let limit: number | undefined;
  for await (const part of body) {
    parts.push(part);
    size += part.byteLength;
    if (limit === undefined && size >= HEAD_BYTES) limit = await limitOf(Buffer.concat(parts).subarray(0, HEAD_BYTES));
    if (limit !== undefined && size > limit) throw new Refusal(`it is bigger than ${limit / MB} MB.`);
  }
  const data = Buffer.concat(parts);
  // Shorter than what is looked at first, so nobody has judged it yet.
  if (limit === undefined) await limitOf(data);
  return data;
}

/**
 * Loads a file from Discord, and from nowhere else: no other address is asked and no redirect is followed. How much
 * arrives is counted, because what is said about its size can be wrong.
 *
 * @param url Where it is.
 * @param options What fetches it and how much of it may come.
 * @returns What is in it. Rejects with a {@link Refusal} that says why there is nothing, in words that go on after a
 *   colon: with {@link NotLoaded} when Discord did not give it.
 */
export async function download(
  url: string,
  { fetch: request, signal, limitOf }: DownloadOptions,
): Promise<Uint8Array> {
  const { href } = addressOf(url);
  try {
    signal.throwIfAborted();
    const response = await request(href, { redirect: 'manual', signal });
    if (!response.ok) {
      await response.body?.cancel();
      throw new NotLoaded(
        GONE_STATUSES.has(response.status)
          ? 'Discord no longer gives it out.'
          : `Discord did not give it out (HTTP ${response.status}).`,
      );
    }
    return await wholeOf(response.body ?? [], limitOf);
  } catch (cause) {
    signal.throwIfAborted();
    if (cause instanceof Refusal) throw cause;
    throw new NotLoaded('it could not be loaded from Discord.', { cause });
  }
}

/**
 * Waits for something else than Discord in the middle of some loading. The time for that does not run meanwhile, and
 * begins anew afterwards.
 */
export type Untimed = <W>(work: Promise<W>) => Promise<W>;

/**
 * Gives some loading a limited time.
 *
 * @param milliseconds How long it may take.
 * @param stop Ends it before that when it fires.
 * @param load Loads something, until its signal fires. It is given a way to wait for something else in between.
 * @returns What was loaded. When the time is up, the reason of the signal is a {@link NotLoaded} that says so.
 */
export async function withinTime<T>(
  milliseconds: number,
  stop: AbortSignal | undefined,
  load: (signal: AbortSignal, untimed: Untimed) => Promise<T>,
): Promise<T> {
  const clock = new AbortController();
  const start = (): NodeJS.Timeout =>
    setTimeout((): void => clock.abort(new NotLoaded('Discord took too long to send it.')), milliseconds);
  let timer = start();
  const untimed: Untimed = async <W>(work: Promise<W>): Promise<W> => {
    clearTimeout(timer);
    try {
      return await work;
    } finally {
      timer = start();
    }
  };
  try {
    return await load(stop ? AbortSignal.any([stop, clock.signal]) : clock.signal, untimed);
  } finally {
    clearTimeout(timer);
  }
}
