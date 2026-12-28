import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { GatewayError, StoppedError } from './errors';
import { BUSY_STATUSES, refusedAnswer, retryAfterMs } from './refusedAnswer';
import { readGatewayJson, throwProblem } from './reply';
import { type DataPolicy, POLICY_SETTINGS } from './request';
import { TimeLimit } from './timeLimit';

/** Speech to be turned into text. */
export interface Speech {
  /** The recording. */
  readonly data: Uint8Array;
  /** Its media type, such as `audio/ogg`. */
  readonly mediaType: string;
}

/**
 * Turns speech into text, which is empty when there are no words in it. Rejects with a {@link GatewayError} when that
 * fails, and with a {@link StoppedError} when the signal ends it.
 */
export type Transcribe = (audio: Speech, signal?: AbortSignal) => Promise<string>;

/** Where and how speech is turned into text. */
export interface TranscriberOptions {
  /** The gateway key, sent with every request. */
  readonly apiKey: string;
  /** Where the gateway's API starts. Only its host counts: transcription has a path of its own there. */
  readonly baseUrl: string;
  /** The model, as the gateway names it. */
  readonly model: string;
  /** What the providers may do with what they are sent. */
  readonly dataPolicy: DataPolicy;
  /** Stands in for the network in tests. */
  readonly fetch?: typeof fetch;
  /** Stands in for the wait before asking again, in tests. The signal ends it early. */
  readonly wait?: (milliseconds: number, signal: AbortSignal) => Promise<unknown>;
}

/** Where the gateway turns speech into text: https://vercel.com/docs/ai-gateway/modalities/speech-to-text */
const PATH = '/v4/ai/transcription-model';

/** How long it may take in all, with the waits for a busy gateway. */
const WHOLE_MS = 60_000;
/** How often a recording is sent again when the gateway is too busy for it. */
const RETRIES = 2;
/** The wait before the first repeat when the gateway names none; it doubles with the next. */
const FIRST_WAIT_MS = 1_000;

/** The part of the answer that is read. It also names the language, the length and where each word is. */
const transcriptSchema = z.object({ text: z.string() });

/** Reads what was said out of a good answer. */
function transcriptOf(text: string): string {
  const json = readGatewayJson(text);
  throwProblem(json);
  const { data, error } = transcriptSchema.safeParse(json);
  if (data) return data.text;
  throw new GatewayError(`AI Gateway sent a response that is not a transcript: ${error.message}`, undefined, {
    cause: error,
    kind: 'unreadable',
  });
}

/** What came of sending a recording: what was said in it, or why the gateway did not take it. */
type Sent = { text: string } | { refused: GatewayError; retryAfter: number | undefined };

/**
 * Makes what turns speech into text, with a transcription model at the Vercel AI Gateway. A recording the gateway is
 * too busy for is sent again after the wait it asks for, twice at most and only when there is time for that.
 *
 * @param options The gateway and the model.
 * @returns It.
 */
export function createTranscriber(options: TranscriberOptions): Transcribe {
  const { apiKey, baseUrl, model, dataPolicy, fetch: request = fetch } = options;
  const wait =
    options.wait ??
    ((milliseconds: number, signal: AbortSignal): Promise<void> => sleep(milliseconds, undefined, { signal }));
  const { href } = new URL(PATH, baseUrl);
  const headers = {
    authorization: `Bearer ${apiKey}`,
    'content-type': 'application/json',
    'ai-gateway-protocol-version': '0.0.1',
    'ai-transcription-model-specification-version': '4',
    'ai-model-id': model,
  };

  const send = async (body: string, signal: AbortSignal): Promise<Sent> => {
    let response: Response;
    let text: string;
    try {
      response = await request(href, { method: 'POST', headers, body, signal });
      text = await response.text();
    } catch (cause) {
      signal.throwIfAborted();
      throw new GatewayError(`AI Gateway could not be reached: ${String(cause)}`, undefined, { cause, kind: 'busy' });
    }
    if (response.ok) return { text: transcriptOf(text) };
    const { status } = response;
    return {
      refused: refusedAnswer(`AI Gateway did not turn speech into text (HTTP ${status})`, status, text),
      retryAfter: retryAfterMs(response.headers.get('retry-after')),
    };
  };

  const sendUntilTaken = async (
    body: string,
    signal: AbortSignal,
    limit: TimeLimit,
    attempt: number = 0,
  ): Promise<string> => {
    const sent = await send(body, signal);
    if ('text' in sent) return sent.text;
    const { refused, retryAfter = FIRST_WAIT_MS * 2 ** attempt } = sent;
    if (!BUSY_STATUSES.has(refused.status ?? 0) || attempt >= RETRIES) throw refused;
    // Whoever is waiting hears of it now, and not once a wait that cannot help is over.
    if (retryAfter >= limit.left) throw refused;
    await wait(retryAfter, signal);
    return sendUntilTaken(body, signal, limit, attempt + 1);
  };

  return async ({ data, mediaType }: Speech, stop?: AbortSignal): Promise<string> => {
    const limit = new TimeLimit({ whole: WHOLE_MS });
    try {
      stop?.throwIfAborted();
      const body = JSON.stringify({
        audio: Buffer.from(data).toString('base64'),
        mediaType,
        providerOptions: { gateway: POLICY_SETTINGS[dataPolicy] },
      });
      return await sendUntilTaken(body, stop ? AbortSignal.any([stop, limit.signal]) : limit.signal, limit);
    } catch (cause) {
      if (stop?.aborted) throw new StoppedError('', { cause });
      limit.signal.throwIfAborted();
      throw cause;
    } finally {
      limit.end();
    }
  };
}
