import { type ApiAttachment, apiAttachment } from '@slipher/testing';

/** A file somebody sends. */
export interface FakeFile {
  /** Its file name. */
  name: string;
  /** What is in it: a text, or bytes. */
  data?: string | Uint8Array<ArrayBuffer>;
  /** Its media type, as the sender's program says; none when absent. */
  contentType?: string;
  /** The size Discord gives in bytes, when it is to be another than that of the data. */
  size?: number;
  /** How long it is, which only a voice message says, in seconds. */
  seconds?: number;
  /** Its width in pixels, which Discord gives for pictures and videos. */
  width?: number;
  /** Its height in pixels. */
  height?: number;
}

/** A file as Discord describes it, with what the mock leaves out. */
export interface SentFile extends ApiAttachment {
  /** How long a voice message is, in seconds. */
  duration_secs?: number;
  /** The loudness of a voice message over its length. */
  waveform?: string;
  /** The width in pixels. */
  width?: number;
  /** The height in pixels. */
  height?: number;
}

/** Where Discord keeps the files people send. */
export interface FakeFiles {
  /**
   * Keeps a file.
   *
   * @param file The file.
   * @returns It as Discord describes it, to be sent with a message or given to a command.
   */
  put: (file: FakeFile) => SentFile;
  /** Stands in for the network: it gives the files that are kept and knows nothing else. */
  fetch: typeof fetch;
}

/**
 * Makes a place for files.
 *
 * @returns It, empty.
 */
export function fakeFiles(): FakeFiles {
  const kept = new Map<string, FakeFile>();
  const put = (file: FakeFile): SentFile => {
    const { name, data = '', contentType, seconds, width, height } = file;
    const { id } = apiAttachment();
    const url = `https://cdn.discordapp.com/attachments/1/${id}/${encodeURIComponent(name)}`;
    kept.set(url, file);
    const { content_type: _, ...described } = apiAttachment({
      id,
      filename: name,
      url,
      size: file.size ?? new Blob([data]).size,
    });
    return {
      ...described,
      ...(contentType === undefined ? {} : { content_type: contentType }),
      ...(seconds === undefined ? {} : { duration_secs: seconds, waveform: '' }),
      ...(width === undefined ? {} : { width }),
      ...(height === undefined ? {} : { height }),
    };
  };
  const give: typeof fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    init?.signal?.throwIfAborted();
    const file = kept.get(input instanceof Request ? input.url : String(input));
    if (!file) return new Response('This content is no longer available.', { status: 404 });
    const { data = '', contentType } = file;
    return new Response(data, { headers: contentType === undefined ? {} : { 'content-type': contentType } });
  };
  return { put, fetch: give };
}
