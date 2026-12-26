import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { defuseToolTags, readMarkedReply, type WrittenCall } from './textToolCalls';

/** What the model is told or what a user asked. */
export interface TextMessage {
  /** Who the model takes to be speaking. */
  role: 'system' | 'user';
  /** What is said. */
  content: string;
}

/** A tool call as it travels to and from the gateway. */
const wireToolCallSchema = z.object({
  id: z.string().min(1),
  type: z.literal('function').default('function'),
  function: z.object({ name: z.string(), arguments: z.string() }),
});

/** What the model said before, sent back so that it can go on from there. */
export interface AssistantMessage {
  /** Always the model. */
  role: 'assistant';
  /** Its text; empty when it only called tools. */
  content: string;
  /** The tools it asked for, each to be answered by a {@link ToolMessage}. */
  tool_calls?: z.infer<typeof wireToolCallSchema>[];
  /** Its thinking, returned unchanged as the gateway sent it. */
  reasoning_details?: z.core.util.JSONType[];
}

/** The result of one tool call. */
export interface ToolMessage {
  /** Always a tool. */
  role: 'tool';
  /** The call this answers. */
  tool_call_id: string;
  /** What the tool gave back. */
  content: string;
}

/** One message of a chat completion request. */
export type ChatMessage = TextMessage | AssistantMessage | ToolMessage;

/** A tool the model may ask for. */
export interface ToolDefinition {
  /** What the model calls it by. */
  name: string;
  /** What it does. */
  description: string;
  /** The JSON schema of its arguments. */
  parameters: Record<string, z.core.util.JSONType>;
}

/** A tool call the model asks for. */
export interface ModelToolCall {
  /** Names the call in the answer to it. */
  id: string;
  /** The tool. */
  name: string;
  /** The arguments, as the model wrote them: JSON if it got them right. */
  arguments: string;
}

/** What the model answered. */
export interface ModelReply {
  /** Its text, trimmed; empty when it only called tools. */
  content: string;
  /** The tools it asks for. */
  toolCalls: ModelToolCall[];
  /** The answer as it goes back into the conversation. */
  message: AssistantMessage;
}

/** What one request may change about the defaults. */
export interface CompletionOptions {
  /** The tools on offer. */
  tools?: readonly ToolDefinition[];
  /** `none` keeps the model from calling any of them. */
  toolChoice?: 'auto' | 'none';
  /** How long the model may think, when not as usual. */
  reasoningEffort?: ReasoningEffort;
}

/** Sends a conversation to the model and gives back its answer. */
export type Complete = (messages: ChatMessage[], options?: CompletionOptions) => Promise<ModelReply>;

/** A request to the AI Gateway that failed. */
export class GatewayError extends Error {
  /**
   * @param message What went wrong.
   * @param status The HTTP status, when the gateway answered with an error.
   * @param options The error behind this one, as its `cause`.
   */
  constructor(
    message: string,
    /** The HTTP status of a refusing answer; absent when there was no answer. */
    readonly status?: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'GatewayError';
  }
}

/** The gateway's effort levels; each model supports only some of them. */
export const REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

/** One of the gateway's effort levels. */
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/** Accepts one of the gateway's effort levels. */
export const reasoningEffortSchema = z.enum(REASONING_EFFORTS);

/** Where and how to ask the model. */
export interface GatewayOptions {
  /** The gateway key, sent with every request. */
  apiKey: string;
  /** The model, as the gateway names it. */
  model: string;
  /** How long the model may think before it answers, unless a request says otherwise. */
  reasoningEffort: ReasoningEffort;
  /** Where the gateway's API starts. */
  baseUrl: string;
  /** The longest answer the model may give. */
  maxTokens: number;
  /** Stands in for the network in tests. */
  fetch?: typeof fetch;
  /** Stands in for the wait before asking again, in tests. */
  wait?: (milliseconds: number) => Promise<unknown>;
}

/** The parts of the gateway's answer that are read. It sends more, which is ignored. */
const completionSchema = z.object({
  choices: z
    .array(
      z.object({
        message: z
          .object({
            content: z.string().nullish(),
            tool_calls: z.array(wireToolCallSchema).nullish(),
            reasoning_details: z.array(z.json()).nullish(),
          })
          .optional(),
        finish_reason: z.string().nullish(),
      }),
    )
    .optional(),
  error: z.object({ message: z.string().optional() }).optional(),
});

type CompletionBody = z.infer<typeof completionSchema>;

const TIMEOUT_MS = 120_000;

/** The answers that say "not now": too many requests, or a gateway that is briefly down. */
const BUSY_STATUSES: ReadonlySet<number> = new Set([429, 502, 503, 504]);
/** How often one request is made again after such an answer. */
const RETRIES = 3;
/** The wait before the first repeat when the gateway names none; it doubles with each further one. */
const FIRST_WAIT_MS = 1_000;
/** A gateway that asks for longer than this is not waited for: the user is. */
const LONGEST_WAIT_MS = 30_000;

/** How often one request is made again when the reply's tool calls cannot be used. */
const REASKS = 2;

/** How long a `Retry-After` header asks to wait: it gives seconds or a date. */
function retryAfterMs(header: string | null): number | undefined {
  if (header === null || !header.trim()) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(seconds, 0) * 1_000;
  const date = Date.parse(header);
  return Number.isNaN(date) ? undefined : Math.max(date - Date.now(), 0);
}

/** The answer's body, or why it cannot be read. */
function readBody(text: string): { body: CompletionBody } | { problem: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (cause) {
    return { problem: `not JSON: ${String(cause)}` };
  }
  const parsed = completionSchema.safeParse(json);
  return parsed.success ? { body: parsed.data } : { problem: `not a chat completion: ${parsed.error.message}` };
}

/**
 * The model's reply. Calls it wrote into its text count as its calls, and their tags are never part of the text.
 * Nothing when the reply cannot be used: tags that make no whole call, or a call when no tool was on offer.
 */
function readReply(body: CompletionBody, tools: readonly ToolDefinition[]): ModelReply | undefined {
  const choice = body.choices?.[0];
  let content = choice?.message?.content?.trim() ?? '';
  let calls = choice?.message?.tool_calls ?? [];
  const marked = readMarkedReply(content, tools);
  if (marked) {
    // Calls the provider did read are the calls: what the text repeats of them is not run a second time.
    if (!calls.length) {
      if (!marked.calls || !tools.length) return undefined;
      calls = marked.calls.map((call: WrittenCall): (typeof calls)[number] => ({
        id: `text_call_${randomUUID()}`,
        type: 'function',
        function: call,
      }));
    }
    content = marked.text;
  }
  if (!content && !calls.length) {
    throw new GatewayError(`The model returned no text (finish reason: ${choice?.finish_reason ?? 'unknown'}).`);
  }
  const reasoning = choice?.message?.reasoning_details;
  return {
    content,
    toolCalls: calls.map((call: (typeof calls)[number]): ModelToolCall => ({ id: call.id, ...call.function })),
    message: {
      role: 'assistant',
      content,
      ...(calls.length ? { tool_calls: calls } : {}),
      ...(reasoning?.length ? { reasoning_details: reasoning } : {}),
    },
  };
}

/**
 * A chat completion through the Vercel AI Gateway's OpenAI-compatible endpoint. A request the gateway is too busy
 * for is made again, after the wait it asks for, a few times. A reply whose tool calls cannot be used is asked for
 * again. Every failure is a {@link GatewayError}.
 *
 * @param options The key, the model and the limits.
 * @returns The function that asks the model.
 */
export function createGatewayClient(options: GatewayOptions): Complete {
  const request = options.fetch ?? fetch;
  const wait = options.wait ?? sleep;

  /** One request and the whole of its answer. */
  const send = async (body: string): Promise<{ response: Response; text: string }> => {
    try {
      const response = await request(`${options.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${options.apiKey}` },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      return { response, text: await response.text() };
    } catch (cause) {
      // Not made again: without an answer there is no telling whether the model is still working on this one.
      throw new GatewayError(`AI Gateway could not be reached: ${String(cause)}`, undefined, { cause });
    }
  };

  /** Sends a request until the gateway takes it, or waiting is no longer worth it. */
  const ask = async (body: string, attempt: number = 0): Promise<{ response: Response; text: string }> => {
    const answer = await send(body);
    const { status, headers } = answer.response;
    if (!BUSY_STATUSES.has(status) || attempt >= RETRIES) return answer;
    const milliseconds = retryAfterMs(headers.get('retry-after')) ?? FIRST_WAIT_MS * 2 ** attempt;
    if (milliseconds > LONGEST_WAIT_MS) return answer;
    await wait(milliseconds);
    return ask(body, attempt + 1);
  };

  /** The answer to a request, when the gateway gave one. */
  const completion = async (body: string): Promise<CompletionBody> => {
    const { response, text } = await ask(body);
    const read = readBody(text);
    if (!response.ok) {
      const reason = 'body' in read ? read.body.error?.message : undefined;
      throw new GatewayError(
        `AI Gateway returned HTTP ${response.status}: ${reason ?? text.slice(0, 300)}`,
        response.status,
      );
    }
    if ('problem' in read) throw new GatewayError(`AI Gateway sent a response that is ${read.problem}`);
    return read.body;
  };

  return async (messages: ChatMessage[], overrides: CompletionOptions = {}): Promise<ModelReply> => {
    const offered = overrides.tools ?? [];
    const tools = offered.length
      ? {
          tools: offered.map((tool: ToolDefinition) => ({ type: 'function', function: tool })),
          tool_choice: overrides.toolChoice ?? 'auto',
        }
      : {};
    const body = JSON.stringify({
      model: options.model,
      messages: messages.map((message: ChatMessage): ChatMessage => ({
        ...message,
        content: defuseToolTags(message.content),
      })),
      max_tokens: options.maxTokens,
      reasoning_effort: overrides.reasoningEffort ?? options.reasoningEffort,
      stream: false,
      ...tools,
    });
    for (let asked = 0; asked <= REASKS; asked++) {
      const reply = readReply(await completion(body), offered);
      if (reply) return reply;
    }
    throw new GatewayError('The model kept writing tool calls as text that cannot be run.');
  };
}
