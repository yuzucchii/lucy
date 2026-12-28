import { z } from 'zod';

/** A picture that goes with a message. */
export interface Picture {
  /** Where it is: an `https:` URL the provider can load, or the picture itself as a `data:` URL. */
  url: string;
}

/** What the model is told or what a user asked. */
export interface TextMessage {
  /** Who the model takes to be speaking. */
  role: 'system' | 'user';
  /** What is said. */
  content: string;
  /** The pictures shown with it. Only some models see them. */
  images?: readonly Picture[];
}

/** A tool call as it travels to and from the gateway. */
export const wireToolCallSchema = z.object({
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

/** A tool the gateway runs by itself while the model answers, such as a web search. Its calls are never seen here. */
export interface ServerTool {
  /** Which one, as the gateway names it. */
  type: `vercel:${string}`;
  /** Its settings, which the model cannot change. */
  config?: Record<string, z.core.util.JSONType>;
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

/** What an answer took, in the model's own tokens. */
export interface TokenUsage {
  /** Tokens the model read. */
  prompt: number;
  /** Tokens it wrote, its thinking included. */
  completion: number;
  /** How many of those it read came from the provider's cache, when the provider says so. */
  cached?: number;
}

/** What the model answered. */
export interface ModelReply {
  /** Its text, trimmed; empty when it only called tools. */
  content: string;
  /** The tools it asks for. */
  toolCalls: ModelToolCall[];
  /** The answer as it goes back into the conversation. */
  message: AssistantMessage;
  /** What it took, with the replies that had to be asked for again. Absent when the gateway did not say. */
  usage?: TokenUsage;
}

/** The gateway's effort levels; each model supports only some of them. */
export const REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

/** One of the gateway's effort levels. */
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

/** Accepts one of the gateway's effort levels. */
export const reasoningEffortSchema = z.enum(REASONING_EFFORTS);

/** What one request may change about the defaults. */
export interface CompletionOptions {
  /** The tools on offer. */
  tools?: readonly ToolDefinition[];
  /** The tools the gateway may run by itself. */
  serverTools?: readonly ServerTool[];
  /** `none` keeps the model from calling any of them, `required` makes it call one. */
  toolChoice?: 'auto' | 'none' | 'required';
  /** How long the model may think, when not as usual. */
  reasoningEffort?: ReasoningEffort;
  /** The model to ask, when not the usual one. */
  model?: string;
  /**
   * Told the whole text so far each time there is more of it, while the model writes. When the request has to be made
   * again, the text starts over. No part of a tool call or of the model's thinking is ever in it.
   */
  onText?: (text: string) => void;
  /** Ends the request when it fires: the promise then rejects with a `StoppedError`. */
  signal?: AbortSignal;
}

/** Sends a conversation to the model and gives back its answer. */
export type Complete = (messages: ChatMessage[], options?: CompletionOptions) => Promise<ModelReply>;
