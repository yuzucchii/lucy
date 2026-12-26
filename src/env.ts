import { z } from 'zod';
import {
  DEFAULT_BASH_PROFILE_PATH,
  DEFAULT_DATABASE_PATH,
  DEFAULT_MODEL_ID,
  DEFAULT_REASONING_EFFORT,
  DEFAULT_SOUL_PATH,
  DEFAULT_TOOL_REASONING_EFFORT,
} from './config';
import { REASONING_EFFORTS, type ReasoningEffort } from './llm/gateway';

/** What the bot takes from its environment: everything that differs between one host's bot and another's. */
export interface Env {
  /** The token the bot logs in to Discord with. */
  discordToken: string;
  /** Who writes the replies. */
  replies: ReplySettings;
  /** The Discord user who may use Malachite and change the personality. Absent: nobody may. */
  ownerId?: string;
  /** The model that answers. */
  model: ModelSettings;
  /** The SQLite file that holds the history. */
  databasePath: string;
  /** The bot's personality file. */
  soulPath: string;
  /** The host's settings for the bot's shell. */
  bashProfilePath: string;
  /** Whether details about people are noted and used. */
  profilesOn: boolean;
  /** The `mlc` program for the command line. Absent: the bot has none, which is so with a remote MCP server. */
  mlcPath?: string;
  /** Absent: no MCP connection, so no `/spawn` or `/agents`. The command line works without it. */
  malachite?: MalachiteSettings;
}

/**
 * Who writes the replies. `gateway`: a model at the AI gateway, asked with its key, for everyone who is allowed.
 * `agent`: the Malachite agent of `MALACHITE_AGENT_ID` on this machine, reached with `mlc`, for the owner, and that
 * model for everyone else who is allowed.
 */
export type ReplySettings =
  | { mode: 'gateway'; apiKey: string }
  | { mode: 'agent'; apiKey: string; agentId: string; command: string };

/** Which model the gateway is asked for and how long it may think. */
export interface ModelSettings {
  /** The model, as the gateway names it. */
  id: string;
  /** How long it may think before it answers. */
  reasoningEffort: ReasoningEffort;
  /** How long it may think after a tool call. */
  toolReasoningEffort: ReasoningEffort;
}

/** How the bot reaches Malachite over MCP: by running `mlc mcp`, or at a URL. */
export type MalachiteSettings = LocalMalachiteSettings | RemoteMalachiteSettings;

/** `mlc mcp` on the bot's own machine. */
export interface LocalMalachiteSettings {
  /** The Malachite agent the bot acts as. */
  agentId: string;
  /** The `mlc` program. */
  command: string;
  /** A local connection has no URL. */
  url?: undefined;
}

/** An MCP server reached over Streamable HTTP. */
export interface RemoteMalachiteSettings {
  /** Its address: https, or http on the bot's own machine. */
  url: string;
  /** Sent as the bearer token. Required unless the server is on the bot's own machine. */
  token?: string;
}

// The messages are fixed text: a validation error never repeats what a variable holds.
const NO_DISCORD_KEY = 'DISCORD_API_KEY is not set. Put it in the .env file in the project root.';
const NO_GATEWAY_KEY =
  'AI_GATEWAY_API_KEY (or VERCEL_AI_GATEWAY_API_KEY) is not set. Put it in the .env file in the project root.';
const BAD_OWNER_ID =
  'DISCORD_OWNER_ID is not a Discord user id (17 to 20 digits). In Discord, turn on Developer Mode, right-click your name and choose "Copy User ID".';
const BAD_REPLY_MODE = 'REPLY_MODE must be gateway or agent.';
const NO_REPLY_AGENT =
  'REPLY_MODE=agent needs MALACHITE_AGENT_ID, the Malachite agent on this machine that writes the replies. MALACHITE_MCP_URL cannot take its place.';
const NO_OWNER_FOR_AGENT = 'REPLY_MODE=agent needs DISCORD_OWNER_ID: the agent answers the owner alone.';
const gatewayKey = z.string({ error: NO_GATEWAY_KEY }).trim().min(1, NO_GATEWAY_KEY);
const BAD_PROFILES = 'PROFILES must be on or off.';
const BOTH_CONNECTIONS ='Set either MALACHITE_MCP_URL or MALACHITE_AGENT_ID, not both.';
const BAD_MCP_URL = 'MALACHITE_MCP_URL is not an http or https URL.';
const INSECURE_MCP_URL = 'MALACHITE_MCP_URL must use https unless the server is on this machine (localhost).';
const CREDENTIALS_IN_MCP_URL = 'MALACHITE_MCP_URL must not hold a user name or password. Use MALACHITE_MCP_TOKEN.';
const NO_MCP_TOKEN = 'MALACHITE_MCP_TOKEN is not set. A server on another machine must ask for a token.';
const BAD_MCP_TOKEN = 'MALACHITE_MCP_TOKEN holds spaces or characters that cannot be sent in a header.';

const effort = (name: string) =>
  z.enum(REASONING_EFFORTS, `${name} must be one of: ${REASONING_EFFORTS.join(', ')}.`);

const envSchema = z
  .object({
    discordToken: z.string({ error: NO_DISCORD_KEY }).trim().min(1, NO_DISCORD_KEY),
    replies: z.discriminatedUnion(
      'mode',
      [
        z.object({ mode: z.literal('gateway'), apiKey: gatewayKey }),
        z.object({
          mode: z.literal('agent'),
          apiKey: gatewayKey,
          agentId: z.string({ error: NO_REPLY_AGENT }).min(1, NO_REPLY_AGENT),
          command: z.string().min(1),
        }),
      ],
      BAD_REPLY_MODE,
    ),
    ownerId: z
      .string()
      .regex(/^\d{17,20}$/, BAD_OWNER_ID)
      .optional(),
    model: z.object({
      id: z.string().min(1),
      reasoningEffort: effort('MODEL_REASONING_EFFORT'),
      toolReasoningEffort: effort('MODEL_TOOL_REASONING_EFFORT'),
    }),
    databasePath: z.string().min(1),
    soulPath: z.string().min(1),
    bashProfilePath: z.string().min(1),
    profilesOn: z.enum(['on', 'off'], BAD_PROFILES).transform((setting: 'on' | 'off'): boolean => setting === 'on'),
  })
  .superRefine((settings: { replies: ReplySettings; ownerId?: string | undefined }, context: z.RefinementCtx): void => {
    if (settings.replies.mode === 'agent' && settings.ownerId === undefined) {
      context.addIssue({ code: 'custom', message: NO_OWNER_FOR_AGENT });
    }
  });

/** The host names that stay on the bot's own machine, as `URL` writes them. */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

const localSchema = z.object({ agentId: z.string().min(1), command: z.string().min(1) });

const remoteSchema = z
  .object({
    url: z.url({ protocol: /^https?$/, error: BAD_MCP_URL }),
    token: z
      .string()
      .regex(/^[\x21-\x7e]+$/, BAD_MCP_TOKEN)
      .optional(),
  })
  .superRefine(({ url, token }: { url: string; token?: string | undefined }, context: z.RefinementCtx): void => {
    if (!URL.canParse(url)) return;
    const { protocol, hostname, username, password } = new URL(url);
    const local = LOOPBACK_HOSTS.has(hostname);
    const problems = [
      protocol === 'http:' && !local && INSECURE_MCP_URL,
      (username || password) && CREDENTIALS_IN_MCP_URL,
      !token && !local && NO_MCP_TOKEN,
    ];
    for (const message of problems) if (message) context.addIssue({ code: 'custom', message });
  });

/** A variable without surrounding white space; a blank one counts as unset. */
function value(env: NodeJS.ProcessEnv, name: string): string | undefined {
  return env[name]?.trim() || undefined;
}

/** What `schema` makes of `input`; its messages, one per line, when it does not accept it. */
function parsed<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new Error(result.error.issues.map((issue: z.core.$ZodIssue): string => issue.message).join('\n'));
  }
  return result.data;
}

/**
 * Reads how the bot reaches Malachite over MCP.
 *
 * @param env The environment.
 * @returns The settings, or undefined when neither a URL nor an agent id is set. Throws when they do not fit.
 */
export function malachiteSettings(env: NodeJS.ProcessEnv): MalachiteSettings | undefined {
  const url = value(env, 'MALACHITE_MCP_URL');
  const agentId = value(env, 'MALACHITE_AGENT_ID');
  if (url && agentId) throw new Error(BOTH_CONNECTIONS);
  if (url) return parsed(remoteSchema, { url, token: value(env, 'MALACHITE_MCP_TOKEN') });
  if (agentId) return parsed(localSchema, { agentId, command: value(env, 'MALACHITE_MLC_PATH') ?? 'mlc' });
  return undefined;
}

/**
 * Reads the settings from the environment. Errors name the variables and never contain values.
 *
 * @param env The environment.
 * @returns The settings.
 */
export function readEnv(env: NodeJS.ProcessEnv): Env {
  const mode = value(env, 'REPLY_MODE')?.toLowerCase() ?? 'gateway';
  const apiKey = value(env, 'AI_GATEWAY_API_KEY') ?? env.VERCEL_AI_GATEWAY_API_KEY;
  const settings = parsed(envSchema, {
    discordToken: env.DISCORD_API_KEY,
    replies:
      mode === 'agent'
        ? { mode, apiKey, agentId: value(env, 'MALACHITE_AGENT_ID'), command: value(env, 'MALACHITE_MLC_PATH') ?? 'mlc' }
        : { mode, apiKey },
    ownerId: value(env, 'DISCORD_OWNER_ID'),
    model: {
      id: value(env, 'MODEL_ID') ?? DEFAULT_MODEL_ID,
      reasoningEffort: value(env, 'MODEL_REASONING_EFFORT') ?? DEFAULT_REASONING_EFFORT,
      toolReasoningEffort: value(env, 'MODEL_TOOL_REASONING_EFFORT') ?? DEFAULT_TOOL_REASONING_EFFORT,
    },
    databasePath: value(env, 'DATABASE_PATH') ?? DEFAULT_DATABASE_PATH,
    soulPath: value(env, 'SOUL_PATH') ?? DEFAULT_SOUL_PATH,
    bashProfilePath: value(env, 'BASH_PROFILE_PATH') ?? DEFAULT_BASH_PROFILE_PATH,
    profilesOn: value(env, 'PROFILES')?.toLowerCase() ?? 'on',
  });
  const malachite = malachiteSettings(env);
  // The command line talks to the Malachite of this machine. With a remote MCP server that is only the same one
  // when the host says so by naming the program.
  const mlcPath = value(env, 'MALACHITE_MLC_PATH') ?? (malachite?.url === undefined ? 'mlc' : undefined);
  return { ...settings, mlcPath, malachite };
}
