import { z } from 'zod';
import {
  type ChatMessage,
  type Complete,
  type CompletionOptions,
  type ModelReply,
  type ModelToolCall,
  type Picture,
  type ServerTool,
  StoppedError,
  type TokenUsage,
} from '../src/llm/gateway';
import { EXTRACTION_INSTRUCTIONS } from '../src/profiles/learner';
import { untilStopped } from '../src/tools/untilStopped';

/** What the model is given to read for details. */
export const materialSchema = z.object({
  already_noted: z.record(z.string(), z.array(z.string())),
  messages: z.array(z.object({ message_id: z.string(), author_id: z.string(), text: z.string() })),
});

/** The messages of one request for details. */
export type Material = z.infer<typeof materialSchema>;

/** A tool call the fake model is to make. */
export interface FakeCall {
  /** The tool. */
  name: string;
  /** Its arguments. */
  args?: Record<string, unknown>;
}

/** A turn of the fake model: the tools it calls, what it says while it calls them, or the error it fails with. */
export type FakeTurn = readonly FakeCall[] | { text: string; calls: readonly FakeCall[] } | Error;

/** One request the fake model was given. */
export interface FakeRequest {
  /** The conversation. */
  messages: ChatMessage[];
  /** The tools on offer and how to think. */
  options: CompletionOptions | undefined;
  /** The pictures shown to the model, of all messages. */
  pictures: readonly Picture[];
  /** The tools the gateway was allowed to run by itself, such as its web search. */
  serverTools: readonly ServerTool[];
}

/** A place at which the fake model waits. */
export interface Hold {
  /** Fulfilled once the model waits there. */
  readonly reached: Promise<void>;
  /** Lets it go on, and keeps it from waiting there again. */
  readonly release: () => void;
}

/** A model that answers from its prompt, and what it was asked. */
export interface FakeModel {
  /** Every prompt the model was given, in order. */
  prompts: string[];
  /** The same, message by message, with what was offered. */
  requests: FakeRequest[];
  /**
   * `wanted` is a text to look for and cite; `answer`, when set, is said instead. While `turns` holds any and tools
   * are on offer, the model takes the next turn; after a result it repeats that result.
   */
  state: {
    wanted: string;
    answer: string;
    turns: FakeTurn[];
    /** The details the model finds in what it is given to read. */
    note: (material: Material) => Record<string, unknown>[];
    /** What the model says when the gateway may run tools by itself: what a web search found. */
    webAnswer: string;
    /** What each reply says that it took; nothing when absent. */
    usage?: TokenUsage;
  };
  /** What the model was given to read for details, in order; these are not among `prompts` and `requests`. */
  readings: Material[];
  /**
   * Makes the model wait in every reply, until it is let go on, as soon as it has written a text.
   *
   * @param text The text: whoever listens has been told everything up to its end by then. Absent: before the first word.
   * @returns What tells that it waits, and what lets it go on.
   */
  hold: (text?: string) => Hold;
  /** Stands in for the AI gateway. It hands its answer over in pieces to whoever listens, and ends when stopped. */
  complete: Complete;
}

/** A hold as the model sees it. */
interface Waiting {
  text: string;
  arrive: () => void;
  released: Promise<void>;
}

/** Into how many pieces an answer is cut at most. */
const PIECES = 8;

/** What the fake model says without calling a tool. */
function said(content: string): ModelReply {
  return { content, toolCalls: [], message: { role: 'assistant', content } };
}

/** A turn in which the fake model calls tools. */
function calling(calls: readonly FakeCall[], content: string, turn: number): ModelReply {
  const toolCalls = calls.map(
    ({ name, args = {} }: FakeCall, i: number): ModelToolCall => ({
      id: `call-${turn}-${i}`,
      name,
      arguments: JSON.stringify(args),
    }),
  );
  return {
    content,
    toolCalls,
    message: {
      role: 'assistant',
      content,
      tool_calls: toolCalls.map(({ id: callId, name, arguments: input }: ModelToolCall) => ({
        id: callId,
        type: 'function',
        function: { name, arguments: input },
      })),
    },
  };
}

/** The lengths a text has grown to while it is written: a few, each at the end of a word, and those that are asked for. */
function lengthsOf(text: string, asked: readonly number[]): number[] {
  const words = [...text.matchAll(/\S+/g)].map((word: RegExpExecArray): number => word.index + word[0].length);
  const every = Math.max(1, Math.ceil(words.length / PIECES));
  const some = words.filter((_: number, i: number): boolean => (i + 1) % every === 0);
  return [...new Set([...some, ...asked, text.length])].filter(Boolean).sort((a: number, b: number): number => a - b);
}

/**
 * Makes a fake model that cites the search result containing `wanted`, and calls the tools it is told to.
 *
 * @returns The model.
 */
export function fakeModel(): FakeModel {
  const prompts: string[] = [];
  const requests: FakeRequest[] = [];
  const readings: Material[] = [];
  const holds = new Set<Waiting>();
  const state: FakeModel['state'] = { wanted: '', answer: '', turns: [], note: () => [], webAnswer: '' };

  const hold = (text: string = ''): Hold => {
    const arrived = Promise.withResolvers<void>();
    const released = Promise.withResolvers<void>();
    const waiting: Waiting = { text, arrive: arrived.resolve, released: released.promise };
    holds.add(waiting);
    const release = (): void => {
      holds.delete(waiting);
      released.resolve();
    };
    return { reached: arrived.promise, release };
  };

  /** Hands a text over in pieces, and waits where it is held. */
  const write = async (text: string, { onText, signal }: CompletionOptions): Promise<void> => {
    let written = '';
    const waitAt = async (length: number): Promise<void> => {
      for (const { text: until, arrive, released } of [...holds]) {
        const at = text.indexOf(until);
        if (at === -1 || at + until.length !== length) continue;
        arrive();
        await untilStopped(released, signal);
      }
      signal?.throwIfAborted();
    };
    const ends = [...holds].flatMap(({ text: until }: Waiting): number[] =>
      text.includes(until) ? [text.indexOf(until) + until.length] : [],
    );
    try {
      await waitAt(0);
      for (const length of lengthsOf(text, ends)) {
        written = text.slice(0, length);
        onText?.(written);
        await waitAt(length);
      }
    } catch (cause) {
      if (signal?.aborted) throw new StoppedError(written, { cause });
      throw cause;
    }
  };

  /** What the model says to a request, or the error it fails with. */
  const replyTo = ({ messages, options, serverTools }: FakeRequest, prompt: string): ModelReply | Error => {
    if (serverTools.length) return said(state.webAnswer || 'Nothing was found.');
    const turn = options?.tools && options.toolChoice !== 'none' ? state.turns.shift() : undefined;
    if (turn instanceof Error) return turn;
    if (turn) return 'calls' in turn ? calling(turn.calls, turn.text, requests.length) : calling(turn, '', requests.length);
    if (state.answer) return said(state.answer);
    const last = messages.at(-1);
    if (last?.role === 'tool') return said(`The tools say: ${last.content}`);
    const ref = new RegExp(`^\\[#(\\d+)\\] [^\\n]*${state.wanted}`, 'm').exec(prompt)?.[1];
    return said(ref ? `Here it is:\n[[${ref}]]` : 'I did not find it.');
  };

  const complete: Complete = async (messages: ChatMessage[], options?: CompletionOptions): Promise<ModelReply> => {
    if (messages[0]?.content === EXTRACTION_INSTRUCTIONS) {
      const material = materialSchema.parse(JSON.parse(messages.at(-1)?.content ?? ''));
      readings.push(material);
      return said(JSON.stringify({ details: state.note(material) }));
    }
    const prompt = messages.map((m: ChatMessage): string => m.content).join('\n');
    const request: FakeRequest = {
      messages,
      options,
      pictures: messages.flatMap((m: ChatMessage): readonly Picture[] => ('images' in m ? (m.images ?? []) : [])),
      serverTools: options?.serverTools ?? [],
    };
    prompts.push(prompt);
    requests.push(request);
    const reply = replyTo(request, prompt);
    await write(reply instanceof Error ? '' : reply.content, options ?? {});
    if (reply instanceof Error) throw reply;
    return state.usage ? { ...reply, usage: state.usage } : reply;
  };
  return { prompts, requests, readings, state, hold, complete };
}
