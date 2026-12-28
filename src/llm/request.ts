import { z } from 'zod';
import type {
  ChatMessage,
  CompletionOptions,
  Picture,
  ReasoningEffort,
  ServerTool,
  ToolDefinition,
} from './conversation';
import { defuseToolTags } from './textToolCalls';

/**
 * What the providers of a model may do with what they are sent.
 *
 * - `no-training`: only providers that promise not to train on it.
 * - `no-retention`: only providers that also keep nothing of it.
 * - `any`: every provider.
 */
export const DATA_POLICIES = ['no-training', 'no-retention', 'any'] as const;

/** What the providers may do with what they are sent: see {@link DATA_POLICIES}. */
export type DataPolicy = (typeof DATA_POLICIES)[number];

/** Accepts one of the data policies. */
export const dataPolicySchema = z.enum(DATA_POLICIES);

/** What every request says, unless its own options say otherwise. */
export interface RequestDefaults {
  /** The model, as the gateway names it. */
  model: string;
  /** How long the model may think before it answers, unless a request says otherwise. */
  reasoningEffort: ReasoningEffort;
  /** The longest answer the model may give. */
  maxTokens: number;
  /** Other models, in the order in which they are asked when the first one fails. */
  fallbacks?: readonly string[];
  /** What the providers may do with what they are sent. Absent: whatever the gateway's account allows. */
  dataPolicy?: DataPolicy;
}

/** How the gateway is told a data policy. */
export const POLICY_SETTINGS: Readonly<Record<DataPolicy, object>> = {
  'no-training': { disallowPromptTraining: true },
  'no-retention': { disallowPromptTraining: true, zeroDataRetention: true },
  any: {},
};

/** A message as the gateway takes it. Pictures make its text one part of several. */
function wireMessage(message: ChatMessage): object {
  const content = defuseToolTags(message.content);
  if (!('images' in message)) return { ...message, content };
  const { role, images = [] } = message;
  if (!images.length) return { role, content };
  // Some providers refuse a part of text that is empty.
  const text = content ? [{ type: 'text', text: content }] : [];
  const pictures = images.map(({ url }: Picture): object => ({ type: 'image_url', image_url: { url } }));
  return { role, content: [...text, ...pictures] };
}

/** The tools on offer: those that are run here, then those the gateway runs. */
function wireTools({ tools = [], serverTools = [], toolChoice = 'auto' }: CompletionOptions): object {
  if (!tools.length && !serverTools.length) return {};
  return {
    tools: [
      ...tools.map((tool: ToolDefinition): object => ({ type: 'function', function: tool })),
      ...serverTools.map(({ type, config }: ServerTool): object => ({ type, ...(config ? { config } : {}) })),
    ],
    tool_choice: toolChoice,
  };
}

/**
 * Puts a request into the gateway's words.
 *
 * @param messages The conversation.
 * @param options What this request changes.
 * @param defaults What it says otherwise.
 * @returns The body of the request, all but whether the answer is to be streamed.
 */
export function wireRequest(
  messages: readonly ChatMessage[],
  options: CompletionOptions,
  defaults: RequestDefaults,
): object {
  const model = options.model ?? defaults.model;
  const others = defaults.fallbacks?.filter((id: string): boolean => id !== model) ?? [];
  return {
    model,
    messages: messages.map(wireMessage),
    max_tokens: defaults.maxTokens,
    reasoning_effort: options.reasoningEffort ?? defaults.reasoningEffort,
    ...wireTools(options),
    providerOptions: {
      gateway: {
        // The provider that writes fastest comes first: each step of a tool loop must be finished before the next.
        sort: 'tps',
        // Turns prompt caching on where a provider has to be told.
        caching: 'auto',
        ...(others.length ? { models: others } : {}),
        ...(defaults.dataPolicy ? POLICY_SETTINGS[defaults.dataPolicy] : {}),
      },
    },
  };
}
