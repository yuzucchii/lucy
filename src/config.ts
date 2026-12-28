import type { DataPolicy, ReasoningEffort } from './llm/gateway';

/** The model that answers, unless MODEL_ID names another. */
export const DEFAULT_MODEL_ID = 'tencent/hy4.1-flash';
/** Off, so answers come sooner. Another model may not support `none`. */
export const DEFAULT_REASONING_EFFORT: ReasoningEffort = 'none';
/**
 * For the turns after a tool call. The gateway lists only `none` and `high` for the default model, so this is the
 * lowest level at which it thinks at all.
 */
export const DEFAULT_TOOL_REASONING_EFFORT: ReasoningEffort = 'high';
/**
 * The models that answer when the first one fails, unless MODEL_FALLBACKS names others. This one takes pictures and
 * tools, and the gateway lists it with no training and zero retention at every provider.
 */
export const DEFAULT_MODEL_FALLBACKS: readonly string[] = ['anthropic/claude-haiku-5.5'];
/** What providers may do with what they are sent, unless DATA_POLICY says otherwise. It is free on every plan. */
export const DEFAULT_DATA_POLICY: DataPolicy = 'no-training';
/** The model that turns voice messages into text, unless TRANSCRIBE_MODEL_ID names another. Its provider keeps data. */
export const DEFAULT_TRANSCRIBE_MODEL_ID = 'openai/gpt-transcribe';
/** The line under the bot's name in Discord, unless BOT_STATUS holds another. */
export const DEFAULT_STATUS_TEXT = 'Ask me anything · /help';
/** The most Discord takes for that line. */
export const STATUS_MAX_CHARS = 128;
/** Where the Vercel AI Gateway takes OpenAI style requests. */
export const GATEWAY_BASE_URL = 'https://ai-gateway.vercel.sh/v1';

/** How long a proposed agent task or tool call waits for the owner's confirmation. */
export const CONFIRM_MS = 5 * 60_000;

/**
 * How long an answer waits for what only Discord can say: a channel's older messages, what a question replies to and
 * who is in a private thread. It comes without what is not there by then.
 */
export const DISCORD_WAIT_MS = 1_500;

/** How long Discord's word on who is in a private thread counts, so that questions in a row do not ask it each time. */
export const THREAD_MEMBER_MS = 60_000;

/**
 * How long an answer waits for the tools of Malachite, for its command line and for MCP each. Both are asked at the same
 * time and remembered for a while, so only a Malachite that hangs or has just been started is met by it.
 */
export const MALACHITE_WAIT_MS = 5_000;

/** After this long of reading the files sent with a question, whoever asked is told that it is what takes the time. */
export const FILES_STATUS_MS = 500;

/**
 * How long the bot waits, when it ends, for the answers it has stopped. What runs it gives it a while: Docker ten seconds.
 */
export const STOP_WAIT_MS = 5_000;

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
/** The folder of the ready-made personalities, relative to the project root. */
export const SOULS_FOLDER = 'souls';
/** The folder of the guides to the model's tools, relative to the project root. */
export const SKILLS_FOLDER = 'skills';
/** The most the edit form holds. As tokens at most a quarter of `LIMITS.promptTokens`. */
export const SOUL_MAX_CHARS = 4000;

/** How much the bot reads and writes for one answer. */
export const LIMITS = {
  /**
   * Estimated tokens for the whole prompt: instructions, chat context and question. With the longest personality, the
   * guides and the longest question there is still room for the last five messages.
   */
  promptTokens: 16_000,
  /** Cap on the model's answer, including any reasoning tokens. */
  answerTokens: 8_000,
  /** Latest messages of the current channel offered to the context. */
  recentMessages: 30,
  /** Best fuzzy search hits offered to the context. */
  searchHits: 40,
  /** How many of them, the best first, bring the messages right before and after them. */
  hitsWithNeighbours: 3,
  /** Messages back to which it is followed what a question replies to. */
  replyChain: 6,
  /** Turns in which the model may call Malachite tools for one request; one more follows to answer. */
  toolSteps: 8,
  /** Tool calls for one request. */
  toolCalls: 16,
  /**
   * Estimated tokens of all tool results of one request. They come on top of `promptTokens`: everyone is given tools, so
   * room left free for them would halve what every question is answered from, and most need no tool.
   */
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
  /** Estimated tokens of the server's own notes in one prompt, taken out of `promptTokens`. */
  serverNoteTokens: 800,
  /** Estimated tokens of the guides to the tools in one prompt, taken out of `promptTokens`. */
  skillTokens: 1_500,
  /** The owner's latest messages of a channel that the Malachite agent is given with a question, at most. */
  agentContextMessages: 10,
  /** Characters of each of them; a longer one is cut. */
  agentContextChars: 500,
} as const;
