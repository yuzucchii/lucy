import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type ModelReply, type ModelToolCall, type TokenUsage, wireToolCallSchema } from './conversation';
import { GatewayError, kindOfProblem, readProblem } from './errors';
import { readMarkedReply, withoutCutTag, type WrittenCall, type WrittenTool } from './textToolCalls';
import { withoutThinking } from './visibleText';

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
  usage: z.unknown().optional(),
});

/** An answer of the gateway that is a chat completion. */
export type Completion = z.infer<typeof completionSchema>;

/**
 * Reads JSON the gateway sent.
 *
 * @param text What it sent.
 * @returns What is in it. Throws a {@link GatewayError} when it is no JSON.
 */
export function readGatewayJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (cause) {
    throw new GatewayError(`AI Gateway sent a response that is not JSON: ${String(cause)}`, undefined, {
      cause,
      kind: 'unreadable',
    });
  }
}

/**
 * Takes the gateway at its word when it says that something went wrong although the answer had begun well.
 *
 * @param json The answer, or a piece of a stream.
 */
export function throwProblem(json: unknown): void {
  const problem = readProblem(json);
  if (!problem) return;
  throw new GatewayError(`AI Gateway could not finish the answer: ${problem.message}`, undefined, {
    kind: kindOfProblem(problem),
  });
}

/**
 * Reads an answer in one piece, or one that was put together from a stream.
 *
 * @param json The answer.
 * @returns The parts of it that are used. Throws a {@link GatewayError} when it is no chat completion.
 */
export function readCompletion(json: unknown): Completion {
  throwProblem(json);
  const { data, error } = completionSchema.safeParse(json);
  if (data) return data;
  throw new GatewayError(`AI Gateway sent a response that is not a chat completion: ${error.message}`, undefined, {
    cause: error,
    kind: 'unreadable',
  });
}

/**
 * The model's reply. Calls it wrote into its text count as its calls, and their tags are never part of the text.
 *
 * @param completion The answer it is in.
 * @param tools The tools that were on offer.
 * @returns The reply, or nothing when it cannot be used: tags that make no whole call, or a call when no tool was on
 * offer. Throws a {@link GatewayError} when there is nothing in it.
 */
export function readReply(completion: Completion, tools: readonly WrittenTool[]): ModelReply | undefined {
  const choice = completion.choices?.[0];
  const finish = choice?.finish_reason ?? 'unknown';
  const isCut = finish === 'length';
  let content = withoutThinking(choice?.message?.content ?? '', !isCut);
  // Cut off at the longest answer allowed, maybe where a tag was just beginning: what stands before it is the answer.
  // Asked again, the model would only reach the same limit.
  if (isCut) content = withoutCutTag(content);
  content = content.trim();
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
    throw new GatewayError(`The model returned no text (finish reason: ${finish}).`, undefined, {
      kind: finish === 'content_filter' ? 'filtered' : 'unreadable',
    });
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

const count = z.int().nonnegative();
const usageSchema = z.object({
  prompt_tokens: count,
  completion_tokens: count,
  prompt_tokens_details: z.object({ cached_tokens: count.nullish() }).nullish(),
});

/**
 * Adds what an answer took to what was taken before it.
 *
 * @param before What the answers before it took, if anything is known of them.
 * @param completion The answer.
 * @returns The sum. An answer that does not say what it took, or not in a way that can be read, adds nothing: that is
 * no reason to throw it away.
 */
export function tokensSpent(before: TokenUsage | undefined, { usage }: Completion): TokenUsage | undefined {
  const { data } = usageSchema.safeParse(usage);
  if (!data) return before;
  const cached = data.prompt_tokens_details?.cached_tokens ?? undefined;
  const cachedInAll =
    cached === undefined && before?.cached === undefined ? {} : { cached: (before?.cached ?? 0) + (cached ?? 0) };
  return {
    prompt: (before?.prompt ?? 0) + data.prompt_tokens,
    completion: (before?.completion ?? 0) + data.completion_tokens,
    ...cachedInAll,
  };
}
