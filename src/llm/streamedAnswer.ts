import { z } from 'zod';
import { GatewayError } from './errors';
import { eventData, LineReader } from './eventStream';
import { type Completion, readCompletion, readGatewayJson, throwProblem } from './reply';

const detailSchema = z.record(z.string(), z.json());

/** A piece of the model's thinking, or all pieces of one block of it. */
type Detail = z.infer<typeof detailSchema>;

/** One event of a stream: what has been added to the answer. */
const chunkSchema = z.object({
  choices: z
    .array(
      z.object({
        delta: z
          .object({
            content: z.string().nullish(),
            tool_calls: z
              .array(
                z.object({
                  index: z.int().nonnegative(),
                  id: z.string().nullish(),
                  function: z.object({ name: z.string().nullish(), arguments: z.string().nullish() }).nullish(),
                }),
              )
              .nullish(),
            reasoning_details: z.array(detailSchema).nullish(),
          })
          .nullish(),
        finish_reason: z.string().nullish(),
      }),
    )
    .nullish(),
  usage: z.unknown().optional(),
});

/** What a stream ends with. */
const DONE = '[DONE]';
/** The fields of a thought that come bit by bit. All others come whole. */
const GROWING = ['text', 'summary'] as const;
/** A thought that cannot be read comes whole. */
const ENCRYPTED = 'reasoning.encrypted';

/** The stream ended before the answer did. */
export class BrokenStreamError extends GatewayError {
  /**
   * @param cause What the network reported, if anything.
   */
  constructor(cause?: unknown) {
    super(`AI Gateway broke off in the middle of the answer${cause ? `: ${String(cause)}` : '.'}`, undefined, {
      cause,
      kind: 'busy',
    });
  }
}

/** Whether `piece` goes on where `block` left off. One without an index can only belong to the block before it. */
function belongs(block: Detail, piece: Detail, isLast: boolean): boolean {
  if (piece.type === ENCRYPTED || block.type !== piece.type) return false;
  return (block.index ?? null) === (piece.index ?? null) && (isLast || typeof piece.index === 'number');
}

/** `block` with `piece` added. */
function grown(block: Detail, piece: Detail): Detail {
  const said = Object.entries(piece).filter(([, value]: [string, z.core.util.JSONType]): boolean => value !== null);
  const whole: Detail = { ...block, ...Object.fromEntries(said) };
  for (const field of GROWING) {
    const before = block[field];
    const more = piece[field];
    if (typeof before === 'string') whole[field] = typeof more === 'string' ? before + more : before;
  }
  return whole;
}

/** An answer that arrives piece by piece. */
class StreamedAnswer {
  private content = '';
  private readonly calls = new Map<number, { id: string; name: string; arguments: string }>();
  private readonly thoughts: Detail[] = [];
  private finishReason?: string;
  private usage?: unknown;

  /** Whether the model has said that it is done. */
  get finished(): boolean {
    return this.finishReason !== undefined;
  }

  /** The text so far, as the model wrote it. */
  get text(): string {
    return this.content;
  }

  /** Adds the data of one event. */
  take(data: string): void {
    const json = readGatewayJson(data);
    throwProblem(json);
    const { data: chunk, error } = chunkSchema.safeParse(json);
    if (!chunk) {
      throw new GatewayError(`AI Gateway sent an event that is no piece of an answer: ${error.message}`, undefined, {
        cause: error,
        kind: 'unreadable',
      });
    }
    this.usage = chunk.usage ?? this.usage;
    const choice = chunk.choices?.[0];
    this.content += choice?.delta?.content ?? '';
    this.finishReason = choice?.finish_reason ?? this.finishReason;
    for (const piece of choice?.delta?.tool_calls ?? []) {
      const call = this.calls.get(piece.index) ?? { id: '', name: '', arguments: '' };
      this.calls.set(piece.index, {
        id: call.id || (piece.id ?? ''),
        name: call.name || (piece.function?.name ?? ''),
        arguments: call.arguments + (piece.function?.arguments ?? ''),
      });
    }
    for (const piece of choice?.delta?.reasoning_details ?? []) this.think(piece);
  }

  /** The answer as it would have come in one piece. */
  whole(): Completion {
    const calls = [...this.calls].sort(([one]: [number, unknown], [other]: [number, unknown]): number => one - other);
    return readCompletion({
      choices: [
        {
          message: {
            content: this.content,
            tool_calls: calls.map(([, { id, ...call }]) => ({ id, type: 'function', function: call })),
            reasoning_details: this.thoughts,
          },
          finish_reason: this.finishReason,
        },
      ],
      usage: this.usage,
    });
  }

  private think(piece: Detail): void {
    const last = this.thoughts.length - 1;
    const at = this.thoughts.findLastIndex((block: Detail, i: number): boolean => belongs(block, piece, i === last));
    if (at < 0) this.thoughts.push(piece);
    else this.thoughts[at] = grown(this.thoughts[at], piece);
  }
}

/** Whether `text` is JSON from beginning to end. */
function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    return false;
  }
}

/** Who follows a stream while it is read. */
export interface StreamListener {
  /** Fires when no more of it is wanted. */
  signal: AbortSignal;
  /** Told of every line, also of those that only keep the connection alive. */
  onLine: () => void;
  /** Told the whole text so far, as the model wrote it, after every event. */
  onContent: (content: string) => void;
}

/** The bytes of `body` until it ends; when it does not end well, `onBreak` is told why. */
async function* untilBroken(
  body: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  onBreak: (cause: unknown) => void,
): AsyncGenerator<Uint8Array, void, void> {
  try {
    yield* body;
  } catch (cause) {
    onBreak(cause);
  }
}

/**
 * Reads an answer that is streamed as server-sent events.
 *
 * @param body The stream's bytes.
 * @param listener Who follows it.
 * @returns The answer as it would have come in one piece. Throws a {@link BrokenStreamError} when the stream ends
 * before the model has said that it is done, and the signal's reason when that fires before.
 */
export async function readStreamedAnswer(
  body: AsyncIterable<Uint8Array> | Iterable<Uint8Array>,
  { signal, onLine, onContent }: StreamListener,
): Promise<Completion> {
  const lines = new LineReader();
  const answer = new StreamedAnswer();
  let broken: unknown;
  const pieces = untilBroken(body, (cause: unknown): void => {
    broken = cause;
  });
  for await (const bytes of pieces) {
    for (const line of lines.read(bytes)) {
      // The lines that came with the last bytes are no longer wanted either.
      signal.throwIfAborted();
      onLine();
      const data = eventData(line);
      if (data === DONE) return answer.whole();
      if (data === undefined) continue;
      answer.take(data);
      onContent(answer.text);
    }
  }
  // A last event without its line break counts when it is whole. One that is cut off says that the stream broke.
  const last = signal.aborted ? undefined : eventData(lines.end());
  if (last === DONE) return answer.whole();
  if (last !== undefined && isJson(last)) {
    answer.take(last);
    onContent(answer.text);
  }
  // Without the closing line the answer is still whole when the model has said that it is done.
  if (answer.finished) return answer.whole();
  signal.throwIfAborted();
  throw new BrokenStreamError(broken);
}
