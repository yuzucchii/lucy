import type { ServerResponse } from 'node:http';
import { PassThrough, Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { z } from 'zod';
import { type Asked, listen, type LocalServer } from './localServer';

const requestSchema = z.looseObject({
  model: z.string(),
  stream: z.boolean(),
  messages: z.array(
    z.looseObject({
      role: z.string(),
      content: z.union([z.string(), z.array(z.looseObject({ type: z.string(), text: z.string().optional() }))]),
    }),
  ),
});

/** A request the program made to the model. */
export interface ModelRequest {
  /** The key it came with. */
  key: string | undefined;
  /** All that the model was given to read, one message after the other. */
  text: string;
  /** Whether the program closed it before the answer was whole. */
  closed: boolean;
}

/** An answer of the model: a whole text, or one that the test writes itself, for which see {@link heldAnswer}. */
export type ModelAnswer = string | Readable;

/** How the gateway writes an event of a stream. */
function event(data: object): string {
  return `data: ${JSON.stringify(data)}\n\n`;
}

/** A piece of an answer, or its end. */
function piece(delta: object, finish: string | null = null): string {
  return event({ choices: [{ index: 0, delta, finish_reason: finish }] });
}

/** The events of an answer, one for each piece of its text. */
async function* events(pieces: AsyncIterable<unknown>): AsyncGenerator<string> {
  for await (const content of pieces) yield piece({ content: z.string().parse(content) });
  yield piece({}, 'stop');
  yield event({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 20 } });
  yield 'data: [DONE]\n\n';
}

/**
 * Makes an answer the test writes itself: `write` says a piece of it, and `end` ends it.
 *
 * @returns The answer.
 */
export function heldAnswer(): PassThrough {
  return new PassThrough({ objectMode: true });
}

/** Stands in for the Vercel AI Gateway. */
export class ModelStandIn {
  /** Every request, in order. */
  readonly requests: ModelRequest[] = [];
  /** What comes back to a request. A test sets it. */
  answer: (request: ModelRequest) => ModelAnswer = (): ModelAnswer => 'Everything is fine.';

  private constructor(
    /** Told what must not happen, such as a request nobody planned. */
    private readonly failed: (what: string) => void,
  ) {}

  /**
   * Starts it.
   *
   * @param failed Told what must not happen, such as a request nobody planned.
   * @returns The stand-in and its server.
   */
  static async start(failed: (what: string) => void): Promise<{ model: ModelStandIn; server: LocalServer }> {
    const model = new ModelStandIn(failed);
    const server = await listen(
      (asked: Asked, response: ServerResponse): Promise<void> => model.take(asked, response),
      failed,
    );
    return { model, server };
  }

  private async take({ method, path, headers, body }: Asked, response: ServerResponse): Promise<void> {
    if (method !== 'POST' || path !== '/v1/chat/completions') {
      this.failed(`The model gateway of the test does not know ${method} ${path}.`);
      response.writeHead(404).end();
      return;
    }
    const { stream, messages } = requestSchema.parse(body);
    const request: ModelRequest = {
      key: headers.authorization?.replace(/^Bearer /, ''),
      text: messages
        .flatMap(({ content }) => (typeof content === 'string' ? [content] : content.map(({ text = '' }) => text)))
        .join('\n\n'),
      closed: false,
    };
    this.requests.push(request);
    if (!stream) {
      this.failed(`The model gateway of the test only streams, and was asked for a whole answer to: ${request.text}`);
      response.writeHead(400).end();
      return;
    }
    response.on('close', (): void => {
      request.closed = !response.writableFinished;
    });
    const answer = this.answer(request);
    // As a model writes: word by word.
    const pieces = typeof answer === 'string' ? Readable.from(answer.match(/\s*\S+\s*$|\s*\S+/g) ?? []) : answer;
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.flushHeaders();
    try {
      await pipeline(pieces, events, response);
    } catch (error) {
      // Closed by the program: whether it was to do so is for the test to say.
      if (!response.destroyed) throw error;
    }
  }
}
