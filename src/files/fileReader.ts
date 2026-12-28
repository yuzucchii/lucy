import type { Picture } from '../llm/gateway';
import { Refusal } from '../refusal';
import { pictureType, textEncoding, withoutMiddle } from './content';
import { download, HEAD_BYTES, LOAD_MS, MB, NotLoaded, resizedAddress, type Untimed, withinTime } from './download';
import type { IncomingFile } from './incomingFile';

/** The text of a file, as the model is to read it. */
export interface FileText {
  /** The name of the file. */
  readonly name: string;
  /** Its text, or its start and its end with a mark between them. */
  readonly text: string;
  /** Whether the file has more text than this. */
  readonly cut: boolean;
}

/** What was found in some files. */
export interface ReadFiles {
  /** The pictures, for the model to see. */
  readonly pictures: Picture[];
  /** The texts, for the model to read. */
  readonly texts: FileText[];
  /** What the model must know about files it is not given whole, or not at all, one sentence each. */
  readonly notes: string[];
}

/** What reading files takes. */
export interface FileReaderOptions {
  /** Fetches them. */
  readonly fetch: typeof fetch;
  /** Told, for the log, why Discord did not give a file. The address is not in it: whoever has that can load the file. */
  readonly onError: (message: string, reason: string) => void;
}

/** The most pictures that are loaded and shown to the model with one question. */
const MOST_PICTURES = 4;
const PICTURE_BYTES = 8 * MB;
const TEXT_BYTES = MB;
const TEXT_CHARS = 40_000;

/** A picture with more bytes than this is asked for smaller. */
const LARGE_PICTURE_BYTES = 2 * MB;
/** The longest side it is then asked for: models see no more detail than that gives. */
const PICTURE_SIDE = 1_568;
/** How long the smaller one may take, so that there is time left for the picture as it was sent. */
const SMALLER_MS = 5_000;

/** The most of a file name that is repeated. */
const NAME_CHARS = 100;

const WHAT_IS_READ = 'I can read PNG, JPEG, WebP and GIF pictures and text files.';
/** For a file that is said to be text: it is in an older encoding, or no text at all. */
const NOT_TEXT = 'it holds no text in UTF-8 or UTF-16.';
const TOO_BIG = `I can read pictures of up to ${PICTURE_BYTES / MB} MB and text files of up to ${TEXT_BYTES / MB} MB.`;
const TOO_MANY = `I can look at ${MOST_PICTURES} pictures at a time.`;

/** A picture that was loaded. */
interface LoadedPicture {
  mediaType: string;
  data: Uint8Array;
}

/** What became of one file: a picture, a text, or why it is neither. */
type Found = LoadedPicture | FileText | Refusal;

/** Says whether a file may be loaded if it is a picture. */
type MayBePicture = () => Promise<boolean>;

/** The name of a file, in one line. */
function nameOf({ name }: IncomingFile): string {
  const line = name.replace(/[\s\p{C}]+/gu, ' ').trim();
  return line.length > NAME_CHARS ? `${line.slice(0, NAME_CHARS).toWellFormed()}…` : line;
}

/** The same between quotation marks, so that it cannot be read as a sentence of the note it stands in. */
function quotedName(file: IncomingFile): string {
  return JSON.stringify(nameOf(file));
}

/** Why something failed, and what was behind that, in one line without any address in it. */
function reasonOf(error: unknown): string {
  const words = error instanceof Error ? error.message : String(error);
  const cause: unknown[] = error instanceof Error && error.cause !== undefined ? [error.cause] : [];
  // One for each address of the same host that was tried.
  const behind: unknown[] = error instanceof AggregateError ? error.errors : cause;
  return [words.replace(/\S*:\/\/\S*/g, '(address)'), ...behind.map(reasonOf)].filter(Boolean).join(' ');
}

/**
 * Says whether a picture is one of the first {@link MOST_PICTURES}, as soon as that is certain: the first ones count, but
 * one takes the place of an earlier one that could not be loaded.
 *
 * @param earlier What becomes of the files before it.
 * @returns Whether there is a place for it. Rejects when the reading of an earlier file does.
 */
async function hasPlace(earlier: readonly Promise<Found>[]): Promise<boolean> {
  if (earlier.length < MOST_PICTURES) return true;
  const { promise, resolve, reject } = Promise.withResolvers<boolean>();
  let [loaded, open] = [0, earlier.length];
  const settle = (found: Found): void => {
    open -= 1;
    if ('mediaType' in found) loaded += 1;
    if (loaded >= MOST_PICTURES) resolve(false);
    else if (loaded + open < MOST_PICTURES) resolve(true);
  };
  for (const one of earlier) one.then(settle, reject);
  return promise;
}

/** Where a large picture can be had smaller, in its own proportions; nothing when it is small or its size is unknown. */
function smallerAddress({ url, size, contentType, width = 0, height = 0 }: IncomingFile): string | undefined {
  // Discord knows the size of a video as well, and would give a picture out of it.
  const isVideo = contentType?.toLowerCase().startsWith('video/');
  if (size <= LARGE_PICTURE_BYTES || !(width > 0 && height > 0) || isVideo) return undefined;
  const scale = Math.min(1, PICTURE_SIDE / Math.max(width, height));
  const [across, down] = [width, height].map((side: number): number => Math.max(1, Math.round(side * scale)));
  return resizedAddress(url, across, down);
}

/** Reads the files people send with a question. What a file is, its first bytes say, whatever its name does. */
export class FileReader {
  /**
   * @param options What fetches the files.
   */
  constructor(
    /** What fetches the files. */
    private readonly options: FileReaderOptions,
  ) {}

  /**
   * Reads files, all at the same time. Only a fifth picture waits, after its first bytes, until it is known whether it is
   * one too many.
   *
   * @param files The files, in the order in which they were sent.
   * @param signal Ends the reading when it fires: the promise then rejects with its reason.
   * @returns What was found in them. A file that cannot be read becomes a note and holds nothing else up.
   */
  async read(files: readonly IncomingFile[], signal?: AbortSignal): Promise<ReadFiles> {
    const looks: Promise<Found>[] = [];
    for (const file of files) looks.push(this.look(file, signal, [...looks]));
    const found = await Promise.all(looks);
    const read: ReadFiles = { pictures: [], texts: [], notes: [] };
    for (const [index, one] of found.entries()) {
      const name = quotedName(files[index]);
      if (one instanceof Refusal) {
        read.notes.push(`${name} was not read: ${one.message}`);
      } else if ('text' in one) {
        read.texts.push(one);
        if (one.cut) read.notes.push(`${name} is long: only its start and its end were read.`);
      } else {
        read.pictures.push({ url: `data:${one.mediaType};base64,${Buffer.from(one.data).toString('base64')}` });
      }
    }
    return read;
  }

  /** Finds out what one file is and reads it, whatever becomes of the files before it. */
  private async look(
    file: IncomingFile,
    stop: AbortSignal | undefined,
    earlier: readonly Promise<Found>[],
  ): Promise<Found> {
    try {
      return await withinTime(LOAD_MS, stop, async (signal: AbortSignal, untimed: Untimed): Promise<Found> => {
        if (file.size > PICTURE_BYTES) throw new Refusal(TOO_BIG);
        const mayBePicture: MayBePicture = () => untimed(hasPlace(earlier));
        return (await this.smaller(file, signal, mayBePicture)) ?? (await this.whole(file, signal, mayBePicture));
      });
    } catch (error) {
      stop?.throwIfAborted();
      if (!(error instanceof Refusal)) throw error;
      if (error instanceof NotLoaded) this.options.onError('Could not load a file from Discord:', reasonOf(error));
      return error;
    }
  }

  /** A large picture as Discord makes it smaller; nothing when there is no need to or Discord does not. */
  private async smaller(
    file: IncomingFile,
    signal: AbortSignal,
    mayBePicture: MayBePicture,
  ): Promise<LoadedPicture | undefined> {
    const address = smallerAddress(file);
    if (address === undefined || !(await mayBePicture())) return undefined;
    try {
      const data = await withinTime(SMALLER_MS, signal, (soon: AbortSignal): Promise<Uint8Array> =>
        download(address, { fetch: this.options.fetch, signal: soon, limitOf: (): number => PICTURE_BYTES }),
      );
      const mediaType = pictureType(data);
      return mediaType === undefined ? undefined : { mediaType, data };
    } catch (error) {
      // The picture as it was sent will do. When all the time is up, that is no longer loaded either.
      if (error instanceof Refusal) return undefined;
      throw error;
    }
  }

  /** A file as it was sent. */
  private async whole(
    file: IncomingFile,
    signal: AbortSignal,
    mayBePicture: MayBePicture,
  ): Promise<LoadedPicture | FileText> {
    const limitOf = async (head: Uint8Array): Promise<number> => {
      if (pictureType(head) !== undefined) {
        if (!(await mayBePicture())) throw new Refusal(TOO_MANY);
        return PICTURE_BYTES;
      }
      if (textEncoding(head) === undefined) {
        throw new Refusal(file.contentType?.toLowerCase().startsWith('text/') ? NOT_TEXT : WHAT_IS_READ);
      }
      if (file.size > TEXT_BYTES) throw new Refusal(TOO_BIG);
      return TEXT_BYTES;
    };
    const data = await download(file.url, { fetch: this.options.fetch, signal, limitOf });
    if (!data.byteLength) throw new Refusal('it is empty.');
    const mediaType = pictureType(data);
    if (mediaType !== undefined) return { mediaType, data };
    const text = new TextDecoder(textEncoding(data.subarray(0, HEAD_BYTES))).decode(data);
    return { name: nameOf(file), text: withoutMiddle(text, TEXT_CHARS), cut: text.length > TEXT_CHARS };
  }
}
