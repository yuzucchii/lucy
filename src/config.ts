import type { ReasoningEffort } from './llm/gateway';

/** The model that answers, unless MODEL_ID names another. */
export const DEFAULT_MODEL_ID = 'tencent/hy4.1-flash';
/** Off, so answers come sooner. Another model may not support `none`. */
export const DEFAULT_REASONING_EFFORT: ReasoningEffort = 'none';
/**
 * For the turns after a tool call. The gateway lists only `none` and `high` for the default model, so this is the
 * lowest level at which it thinks at all.
 */
export const DEFAULT_TOOL_REASONING_EFFORT: ReasoningEffort = 'high';
/** Where the Vercel AI Gateway takes OpenAI style requests. */
export const GATEWAY_BASE_URL = 'https://ai-gateway.vercel.sh/v1';

/** How long a proposed agent task or tool call waits for the owner's confirmation. */
export const CONFIRM_MS = 5 * 60_000;

/** How long the bot rests between two looks for what agents have said, for their channels. */
export const RELAY_MS = 10_000;

/**
 * How long the Malachite agent has for one reply before the bot stops waiting for it: long work, and an approval that
 * waits for the owner, take hours. It is the longest `mlc` waits.
 */
export const AGENT_REPLY_MINUTES = 24 * 60;

/** How long `/ask` waits for the Malachite agent: Discord takes the answer to a command for 15 minutes. */
export const ASK_REPLY_MINUTES = 14;

/** After this long a `git push` is stopped. */
export const PUSH_TIMEOUT_MS = 5 * 60_000;

/** After this long a channel's new messages are read for details, even when few are waiting. */
export const PROFILE_MAX_WAIT_MS = 6 * 60 * 60_000;
/** How long a channel rests after reading it for details failed. */
export const PROFILE_RETRY_MS = 10 * 60_000;
/** The folder of the profiles, next to the database. */
export const PROFILE_FOLDER = 'profiles';

/** The SQLite file of the history, unless DATABASE_PATH names another. */
export const DEFAULT_DATABASE_PATH = 'data/chatbot.db';
/** The host's settings for the bot's shell, unless BASH_PROFILE_PATH names another file. */
export const DEFAULT_BASH_PROFILE_PATH = 'bash_profile';
/** The bot's personality, unless SOUL_PATH names another file. */
export const DEFAULT_SOUL_PATH = 'SOUL.md';
/** The personality used while there is none, relative to the project root. */
export const SOUL_EXAMPLE_FILE = 'SOUL.example.md';
/** The folder of the guides to the model's tools, relative to the project root. */
export const SKILLS_FOLDER = 'skills';
/** The most the edit form holds. As tokens at most about a third of `LIMITS.promptTokens`. */
export const SOUL_MAX_CHARS = 4000;

/** How much the bot reads and writes for one answer. */
export const LIMITS = {
  /** Estimated tokens for the whole prompt: instructions, chat context and question. */
  promptTokens: 12_000,
  /** Cap on the model's answer, including any reasoning tokens. */
  answerTokens: 8_000,
  /** Latest messages of the current channel offered to the context. */
  recentMessages: 30,
  /** Best fuzzy search hits offered to the context. */
  searchHits: 40,
  /** History pages (100 messages each) read before answering; the rest loads in the background. */
  foregroundHistoryPages: 10,
  /** Turns in which the model may call Malachite tools for one request; one more follows to answer. */
  toolSteps: 8,
  /** Tool calls for one request. */
  toolCalls: 16,
  /** Estimated tokens of all tool results of one request, taken out of `promptTokens`. */
  toolResultTokens: 6_000,
  /** Estimated tokens of one tool result; a longer one is cut in the middle. */
  tokensPerToolResult: 2_500,
  /** New messages of a channel gathered before the model reads them for details about their authors. */
  profileBatch: 20,
  /** The most messages of a channel read for details in one go. */
  profileWindow: 100,
  /** Details kept about one person. */
  profileDetails: 40,
  /** Estimated tokens of the profile notes in one prompt, taken out of `promptTokens`. */
  profileTokens: 800,
  /** Estimated tokens of the guides to the tools in one prompt, taken out of `promptTokens`. */
  skillTokens: 1_500,
  /** The owner's latest messages of a channel that the Malachite agent is given with a question, at most. */
  agentContextMessages: 10,
  /** Characters of each of them; a longer one is cut. */
  agentContextChars: 500,
} as const;
