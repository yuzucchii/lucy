import { setTimeout as sleep } from 'node:timers/promises';
import type { ChatMessage, Complete, CompletionOptions, ModelReply, TokenUsage } from './conversation';
import { GatewayError, StoppedError } from './errors';
import { BUSY_STATUSES, refusedAnswer, retryAfterMs } from './refusedAnswer';
import { type Completion, readCompletion, readGatewayJson, readReply, tokensSpent } from './reply';
import { type RequestDefaults, wireRequest } from './request';
import { BrokenStreamError, readStreamedAnswer } from './streamedAnswer';
import { TimeLimit, type TimeLimits } from './timeLimit';
import { settledText } from './visibleText';

export * from './conversation';
export * from './errors';
export * from './request';

/** Where and how to ask the model. */
export interface GatewayOptions extends RequestDefaults {
  /** The gateway key, sent with every request. */
  apiKey: string;
  /** Where the gateway's API starts. */
  baseUrl: string;
  /** Told, in one line for the log, when the client changes how it asks. */
  onNote?: (line: string) => void;
  /** Stands in for the network in tests. */
  fetch?: typeof fetch;
  /** Stands in for the wait before asking again, in tests. The signal ends it early. */
  wait?: (milliseconds: number, signal?: AbortSignal) => Promise<unknown>;
}

/** An answer in one piece shows nothing until it is there. */
const LIMITS_IN_ONE_PIECE: TimeLimits = { whole: 120_000 };
/** A stream shows that it is alive: the gateway sends comments while the model is still thinking. */
const LIMITS_OF_STREAM: TimeLimits = { whole: 300_000, first: 60_000, next: 45_000 };

/** How often one request is made again after an answer that says "not now". */
const RETRIES = 3;
/** The wait before the first repeat when the gateway names none; it doubles with each further one. */
const FIRST_WAIT_MS = 1_000;
/** A gateway that asks for longer than this is not waited for: the user is. */
const LONGEST_WAIT_MS = 30_000;

/** How often one request is made again when the reply's tool calls cannot be used. */
const REASKS = 2;

/** One request to the gateway. */
interface Asking {
  /** Its body. */
  body: string;
  /** How long it may take. */
  limits: TimeLimits;
  /** Reads a good answer while its time runs; `signal` fires when that is up or the asker has stopped it. */
  read: (response: Response, signal: AbortSignal, limit: TimeLimit) => Promise<Completion>;
  /** The asker's own signal. */
  stop: AbortSignal | undefined;
}

/** What the network gives; why it gave nothing when it fails. */
async function reached<T>(signal: AbortSignal, work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (cause) {
    signal.throwIfAborted();
    // Not made again: without an answer there is no telling whether the model is still working on this one.
    throw new GatewayError(`AI Gateway could not be reached: ${String(cause)}`, undefined, { cause, kind: 'busy' });
  }
}

/** Reads an answer in one piece. */
async function readWhole(response: Response, signal: AbortSignal): Promise<Completion> {
  return readCompletion(readGatewayJson(await reached(signal, response.text())));
}

/** Whether an answer came in one piece, though it was asked for as a stream. */
function isInOnePiece({ headers }: Response): boolean {
  return headers.get('content-type')?.toLowerCase().startsWith('application/json') ?? false;
}

/**
 * A chat completion through the Vercel AI Gateway's OpenAI-compatible endpoint. A request the gateway is too busy
 * for is made again, after the wait it asks for, a few times. A reply whose tool calls cannot be used is asked for
 * again. Someone who wants to follow the text gets the answer streamed, unless the gateway refuses to. Every failure
 * is a {@link GatewayError}, and a request that was stopped ends in a {@link StoppedError}.
 *
 * @param options The key, the model and the limits.
 * @returns The function that asks the model.
 */
export function createGatewayClient(options: GatewayOptions): Complete {
  const request = options.fetch ?? fetch;
  const wait =
    options.wait ??
    ((milliseconds: number, signal?: AbortSignal): Promise<void> => sleep(milliseconds, undefined, { signal }));
  let streams = true;

  /** Makes a request until the gateway takes it, or waiting is no longer worth it. */
  const ask = async (asking: Asking, attempt: number = 0): Promise<Completion> => {
    const { body, limits, read, stop } = asking;
    const limit = new TimeLimit(limits);
    const signal = stop ? AbortSignal.any([stop, limit.signal]) : limit.signal;
    let retryAfter: string | null;
    let refused: GatewayError;
    try {
      signal.throwIfAborted();
      const response = await reached(
        signal,
        request(`${options.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${options.apiKey}` },
          body,
          signal,
        }),
      );
      if (response.ok) return await read(response, signal, limit);
      retryAfter = response.headers.get('retry-after');
      const { status } = response;
      refused = refusedAnswer(`AI Gateway returned HTTP ${status}`, status, await reached(signal, response.text()));
    } finally {
      limit.end();
    }
    if (!BUSY_STATUSES.has(refused.status ?? 0) || attempt >= RETRIES) throw refused;
    const milliseconds = retryAfterMs(retryAfter) ?? FIRST_WAIT_MS * 2 ** attempt;
    if (milliseconds > LONGEST_WAIT_MS) throw refused;
    await wait(milliseconds, stop);
    return ask(asking, attempt + 1);
  };

  const askWhole = (body: object, stop: AbortSignal | undefined): Promise<Completion> =>
    ask({ body: JSON.stringify({ ...body, stream: false }), limits: LIMITS_IN_ONE_PIECE, read: readWhole, stop });

  /** The answer as a stream. One that breaks off before it has shown any text is asked for once more. */
  const askStream = async (
    body: object,
    show: (text: string) => void,
    stop: AbortSignal | undefined,
    again: boolean = true,
  ): Promise<Completion> => {
    let written = false;
    const read = (response: Response, signal: AbortSignal, limit: TimeLimit): Promise<Completion> =>
      isInOnePiece(response)
        ? readWhole(response, signal)
        : readStreamedAnswer(response.body ?? [], {
            signal,
            onLine: (): void => limit.heard(),
            onContent: (content: string): void => {
              const text = settledText(content);
              if (!text) return;
              written = true;
              show(text);
            },
          });
    try {
      const streamed = JSON.stringify({ ...body, stream: true, stream_options: { include_usage: true } });
      return await ask({ body: streamed, limits: LIMITS_OF_STREAM, read, stop });
    } catch (error) {
      if (!(error instanceof BrokenStreamError) || written || !again) throw error;
      return askStream(body, show, stop, false);
    }
  };

  /** The answer as a stream or, once the gateway has refused one that it then gave in one piece, in one piece. */
  const askShowing = async (
    body: object,
    show: (text: string) => void,
    stop: AbortSignal | undefined,
  ): Promise<Completion> => {
    if (!streams) return askWhole(body, stop);
    try {
      return await askStream(body, show, stop);
    } catch (error) {
      if (!(error instanceof GatewayError) || error.status !== 400 || error.kind === 'policy') throw error;
      const completion = await askWhole(body, stop);
      // Another request may have found it out in the meantime.
      if (streams) {
        const reason = error.message.replace(/\s+/g, ' ');
        options.onNote?.(`Answers come in one piece until the next start. ${reason}`);
      }
      streams = false;
      return completion;
    }
  };

  return async (messages: ChatMessage[], overrides: CompletionOptions = {}): Promise<ModelReply> => {
    const { onText, signal, tools = [] } = overrides;
    const body = wireRequest(messages, overrides, options);
    let shown = '';
    const show = (text: string): void => {
      if (!text || text === shown) return;
      shown = text;
      onText?.(text);
    };
    let usage: TokenUsage | undefined;
    try {
      for (let asked = 0; asked <= REASKS; asked++) {
        signal?.throwIfAborted();
        const completion = await (onText ? askShowing(body, show, signal) : askWhole(body, signal));
        usage = tokensSpent(usage, completion);
        const reply = readReply(completion, tools);
        if (!reply) continue;
        // Whoever has stopped it is told no more, and may still do so on being told the last of it.
        signal?.throwIfAborted();
        // What was held back because a tag might have begun there, or all of it when it came in one piece.
        show(reply.content);
        signal?.throwIfAborted();
        return { ...reply, ...(usage ? { usage } : {}) };
      }
    } catch (cause) {
      if (signal?.aborted) throw new StoppedError(shown, { cause });
      throw cause;
    }
    throw new GatewayError('The model kept writing tool calls as text that cannot be run.', undefined, {
      kind: 'unreadable',
    });
  };
}
