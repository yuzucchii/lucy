import type { Transcribe } from '../llm/transcribe';
import { Refusal } from '../refusal';
import { isRecording } from './content';
import { download, LOAD_MS, MB, withinTime } from './download';
import type { IncomingFile } from './incomingFile';

/** What listening to voice messages takes. */
export interface VoiceReaderOptions {
  /** Turns speech into text. */
  readonly transcribe: Transcribe;
  /** Fetches the recordings. */
  readonly fetch: typeof fetch;
}

const MOST_MINUTES = 10;
/**
 * How long a recording is, only its sender says, so it is the size that keeps it short. Ten minutes take less than this
 * even at 64 kbit/s, which is a good quality for speech.
 */
const MOST_BYTES = 5 * MB;

const NOT_A_VOICE_MESSAGE = 'I can only listen to voice messages.';
const TOO_LONG = `That voice message is too long for me. I can listen to ${MOST_MINUTES} minutes at most.`;
const TOO_BIG = `That voice message is too big for me. I can listen to ${MOST_BYTES / MB} MB at most.`;
const NOT_RECORDED = 'it is not a recording that Discord made.';
const NOTHING_HEARD = 'I could not make out any words in that voice message. Try recording it again, or write it to me.';

/** The media type of a recording without its details, such as the codec; nothing when it is no recording. */
function audioType({ contentType = '' }: IncomingFile): string | undefined {
  const type = contentType.split(';')[0].trim().toLowerCase();
  return type.startsWith('audio/') ? type : undefined;
}

/** Turns the voice messages people send into text. */
export class VoiceReader {
  /**
   * @param options What turns speech into text and what fetches it.
   */
  constructor(
    /** What turns speech into text and what fetches it. */
    private readonly options: VoiceReaderOptions,
  ) {}

  /**
   * Listens to a voice message.
   *
   * @param file The recording. One that does not say how long it is, as only voice messages do, is not listened to:
   *   what it costs depends on that.
   * @param signal Ends it when it fires: the promise then rejects.
   * @returns What was said. Rejects with a {@link Refusal} when it cannot be listened to, and with a `GatewayError`
   *   when the model fails.
   */
  async hear(file: IncomingFile, signal?: AbortSignal): Promise<string> {
    const { url, size, seconds } = file;
    const mediaType = audioType(file);
    if (mediaType === undefined || seconds === undefined) throw new Refusal(NOT_A_VOICE_MESSAGE);
    if (!(seconds <= MOST_MINUTES * 60)) throw new Refusal(TOO_LONG);
    if (size > MOST_BYTES) throw new Refusal(TOO_BIG);
    const data = await this.load(url, signal);
    const text = (await this.options.transcribe({ data, mediaType }, signal)).trim();
    if (!text) throw new Refusal(NOTHING_HEARD);
    return text;
  }

  /** Loads a recording. What is none is left after its first bytes. */
  private async load(url: string, stop: AbortSignal | undefined): Promise<Uint8Array> {
    const limitOf = (head: Uint8Array): number => {
      if (!isRecording(head)) throw new Refusal(NOT_RECORDED);
      return MOST_BYTES;
    };
    try {
      return await withinTime(LOAD_MS, stop, (signal: AbortSignal): Promise<Uint8Array> =>
        download(url, { fetch: this.options.fetch, signal, limitOf }),
      );
    } catch (error) {
      stop?.throwIfAborted();
      if (!(error instanceof Refusal)) throw error;
      throw new Refusal(`I could not listen to that voice message: ${error.message}`, { cause: error });
    }
  }
}
