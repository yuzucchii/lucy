import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { z } from 'zod';
import { Refusal } from '../refusal';
import { type Remembered, remembered } from '../remembered';
import { untilStopped } from '../tools/untilStopped';
import { redactSecrets } from './redact';
import {
  type AgentRoom,
  type ChildAgent,
  parseChildren,
  parseReport,
  parseRoomMessages,
  parseRooms,
  parseSpawnedName,
  type RoomMessage,
} from './replies';
import { isReadOnly } from './toolPolicy';

/** A call to Malachite that failed. */
export class MalachiteError extends Refusal {
  /** Tells this error from other refusals in the log. */
  override name = 'MalachiteError';
}

/** How to reach Malachite over MCP, and what never to give back. */
export type MalachiteOptions = (LocalServer | RemoteServer) & {
  /** The bot's own keys. They are blanked out of everything a tool gives back. */
  secrets?: readonly string[];
  /** The clock the age of the remembered tools is told by, in milliseconds; the system's when absent. */
  now?: () => number;
};

/** `mlc mcp` on the bot's own machine: how to run it and as whom. */
export interface LocalServer {
  /** The `mlc` program. */
  command: string;
  /** Arguments before `mcp`, for running a stand-in. */
  commandArgs?: string[];
  /** The Malachite agent the bot acts as. The agents it starts are that agent's children. */
  agentId: string;
  /** `inherit` shows what `mlc` itself reports, which names local paths. */
  stderr?: 'ignore' | 'inherit';
  /** A local server has no URL. */
  url?: undefined;
}

/** An MCP server reached over Streamable HTTP. */
export interface RemoteServer {
  /** Its address. Whether it may be reached without TLS is the caller's to check. */
  url: string;
  /** Sent as the bearer token with every request. */
  token?: string;
}

/** The arguments of a tool call: a JSON object. */
export const toolArgumentsSchema = z.record(z.string(), z.json());

/** The arguments of a tool call. */
export type ToolArguments = z.infer<typeof toolArgumentsSchema>;

/** A tool as the server lists it for the bot's agent. */
export interface DiscoveredTool {
  /** What it is called by. */
  name: string;
  /** What it does. */
  description: string;
  /** The JSON schema of its arguments. */
  inputSchema: ToolArguments;
}

/** What a tool gave back. */
export interface ToolResult {
  /** Its text. */
  text: string;
  /** Whether the tool failed or was refused. */
  isError: boolean;
}

const listedToolsSchema = z.array(
  z.object({ name: z.string().min(1), description: z.string().default(''), inputSchema: toolArgumentsSchema }),
);

const resultSchema = z.object({
  content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
  isError: z.boolean().default(false),
});

/**
 * Listed by `mlc mcp`, and never offered to the model or called.
 *
 * `authorize` is for Claude Code's `--permission-prompt-tool` and "not meant to be called directly": it decides
 * whether another program's tool may run.
 *
 * `bash` is the shell of a coding agent, listed when the bot's agent is not on Claude Code. It runs in that agent's
 * sandbox, which shuts it off from the daemon, so no `mlc` command works there. The bot has a shell of its own under
 * that name (`shell.ts`).
 */
const WITHHELD_TOOLS: ReadonlySet<string> = new Set(['authorize', 'bash']);

/** What `/spawn` and `/agents` need. */
const SPAWN_TOOLS = ['spawn_agent', 'list_children', 'read_channel'] as const;
type SpawnTool = (typeof SPAWN_TOOLS)[number];

/** What sending a started agent a message needs. */
const ASK_TOOLS = ['ask_child'] as const;
/** What reading the rooms of started agents needs. */
const ROOM_TOOLS = ['list_channels', 'read_channel'] as const;

/**
 * How long what Malachite can do is remembered: its tools, and the help of its command line. Both change only when
 * Malachite is updated or set up differently.
 */
export const OFFER_MEMORY = { freshMs: 10 * 60_000, staleMs: 24 * 60 * 60_000 } as const;

/** How Malachite names itself in the MCP handshake. */
const SERVER_NAME = 'malachite';

const TIMEOUT_MS = 60_000;
/** Longer than the two minutes Malachite holds a call that waits for an approval there, so that its answer arrives. */
const CALL_TIMEOUT_MS = 150_000;
/** How long a server may take to end a session. The answer is there by then, and whoever asked waits for this too. */
const GOODBYE_MS = 3_000;
/** The most messages `read_channel` gives. */
const ROOM_MESSAGES = 200;

/** Fails unless the server offers every tool in `needed`; `missing` says what it means when it does not. */
function demand(tools: readonly DiscoveredTool[], needed: readonly string[], missing: string): void {
  const offered = new Set(tools.map((listed: DiscoveredTool): string => listed.name));
  if (!needed.every((name: string): boolean => offered.has(name))) throw new MalachiteError(missing);
}

/** The text of an answer. Malachite's own refusals say what to do, for example that the agent is offline. */
function answerText({ text, isError }: ToolResult): string {
  if (isError) throw new MalachiteError(`Malachite refused: ${text}`);
  return text;
}

/**
 * Malachite over MCP: through `mlc mcp` on stdio, or at a URL over Streamable HTTP. One short session per call, so a
 * restarted server needs no reconnecting. A started program gets the MCP library's minimal environment, never the
 * bot's keys; a server at a URL gets its own token and nothing else.
 *
 * Which tools may run unasked is not decided here: `MalachiteGate` is the only caller.
 */
export class Malachite {
  /** The tools as a session last listed them. */
  private readonly offered: Remembered<DiscoveredTool[]>;

  /**
   * @param options How to reach the server.
   */
  constructor(
    /** How to reach the server. */
    private readonly options: MalachiteOptions,
  ) {
    this.offered = remembered(
      (): Promise<DiscoveredTool[]> =>
        this.session((_: Client, tools: DiscoveredTool[]): Promise<DiscoveredTool[]> => Promise.resolve(tools)),
      {
        ...OFFER_MEMORY,
        now: options.now,
        // A server that is still starting lists nothing yet, which the next question must not be told as well.
        worthKeeping: (tools: DiscoveredTool[]): boolean => tools.length > 0,
      },
    );
  }

  /**
   * Lists the tools the server offers the bot's agent, for telling the model what there is. The list is remembered for
   * a while ({@link OFFER_MEMORY}), unless it is empty, so it can name a tool that is gone: calling that one is refused,
   * because every call goes by what the server lists at that moment. Changes nothing.
   *
   * @returns The tools, as a copy that is the caller's own.
   */
  async tools(): Promise<DiscoveredTool[]> {
    return structuredClone(await this.offered.get());
  }

  /**
   * Lists the tools in the background, so that the first question need not wait for them.
   *
   * @param onFailure Told why, in one line that is safe to log, when that fails, or later when a remembered list cannot
   *   be renewed. It must not throw.
   * @returns Nothing.
   */
  warm(onFailure: (line: string) => void): void {
    this.offered.warm(onFailure);
  }

  /**
   * Calls one of the listed tools.
   *
   * @param tool Its name.
   * @param args Its arguments, sent as they are.
   * @returns What it gave back, also when it refused.
   */
  async run(tool: string, args: ToolArguments): Promise<ToolResult> {
    return this.invoke(tool, args, [tool], `Malachite does not offer this agent a tool called \`${tool}\`.`);
  }

  /**
   * Connects and makes sure the agent is offered the spawn tools. Changes nothing.
   *
   * @returns The agents it has started.
   */
  async check(): Promise<ChildAgent[]> {
    return this.children();
  }

  /**
   * Starts an agent with exactly `task`.
   *
   * @param task What the agent is told.
   * @returns The new agent's name.
   */
  async spawn(task: string): Promise<string> {
    const reply = await this.call('spawn_agent', { task });
    const name = parseSpawnedName(reply);
    if (!name) {
      throw new MalachiteError(
        'Malachite took the task, but its answer did not name the new agent. Look in the Malachite app before trying again.',
      );
    }
    return name;
  }

  /**
   * Lists the agents started by the bot's own Malachite agent.
   *
   * @returns The agents.
   */
  async children(): Promise<ChildAgent[]> {
    return parseChildren(await this.call('list_children', {}));
  }

  /**
   * Looks for the finish summary a child sent back, in the room of the bot's own Malachite agent.
   *
   * @param child The child's name.
   * @returns The summary, or undefined when there is none yet.
   */
  async report(child: string): Promise<string | undefined> {
    return parseReport(await this.call('read_channel', { limit: ROOM_MESSAGES }), child);
  }

  /**
   * Sends a started agent a message, as its parent. It turns an agent that is off on again, and does not wait.
   *
   * @param child The agent's name.
   * @param text The message, sent as it is.
   * @returns Once Malachite has it.
   */
  async ask(child: string, text: string): Promise<void> {
    await this.call('ask_child', { agent: `@${child}`, text, wait: false }, ASK_TOOLS);
  }

  /**
   * Reads the latest messages in the rooms of agents, in one session.
   *
   * @param agents The agents' names.
   * @param now The time, in milliseconds since 1970.
   * @returns The messages by agent name; an agent without a room has no entry.
   */
  async conversations(agents: readonly string[], now: number): Promise<Map<string, RoomMessage[]>> {
    return this.session(async (client: Client, tools: DiscoveredTool[]): Promise<Map<string, RoomMessage[]>> => {
      demand(tools, ROOM_TOOLS, 'Malachite does not offer this agent the tools that read its channels.');
      const read = async (tool: (typeof ROOM_TOOLS)[number], args: ToolArguments): Promise<string> =>
        answerText(await this.request(client, tool, args));
      const rooms: Map<string, AgentRoom> = parseRooms(await read('list_channels', {}));
      const conversations = new Map<string, RoomMessage[]>();
      for (const agent of agents) {
        const room = rooms.get(agent);
        if (!room) continue;
        const reply = await read('read_channel', { ...room, limit: ROOM_MESSAGES, ids: true });
        conversations.set(agent, parseRoomMessages(reply, now));
      }
      return conversations;
    });
  }

  /** Calls a tool the bot itself relies on and gives back its text. A refusal is a {@link MalachiteError}. */
  private async call(
    tool: SpawnTool | (typeof ASK_TOOLS)[number],
    args: ToolArguments,
    needed: readonly string[] = SPAWN_TOOLS,
  ): Promise<string> {
    return answerText(
      await this.invoke(
        tool,
        args,
        needed,
        'Malachite does not offer this agent the spawn tools. Check MALACHITE_AGENT_ID and that the agent may spawn agents.',
      ),
    );
  }

  /** Calls a tool in an open session, blanking the bot's keys out of the answer. */
  private async request(client: Client, tool: string, args: ToolArguments): Promise<ToolResult> {
    const answer = await client.callTool({ name: tool, arguments: args }, { timeout: CALL_TIMEOUT_MS });
    const result = resultSchema.parse(answer);
    const text = result.content.map((part: (typeof result.content)[number]): string => part.text ?? '').join('');
    return { text: redactSecrets(text, this.options.secrets ?? []), isError: result.isError };
  }

  /** Calls `tool` in a session in which all of `needed` are listed; `missing` says what it means when they are not. */
  private async invoke(
    tool: string,
    args: ToolArguments,
    needed: readonly string[],
    missing: string,
  ): Promise<ToolResult> {
    let sent = false;
    try {
      return await this.session(async (client: Client, tools: DiscoveredTool[]): Promise<ToolResult> => {
        demand(tools, needed, missing);
        sent = true;
        return this.request(client, tool, args);
      });
    } catch (cause) {
      // A call that only reads can simply be made again.
      if (!sent || isReadOnly(tool)) throw cause;
      throw new MalachiteError(
        `Malachite did not confirm, so \`${tool}\` may or may not have run. Look in the Malachite app before trying again.`,
        { cause },
      );
    }
  }

  /** Runs `work` in a session of its own. Failures are {@link MalachiteError}s that name no path or address. */
  private async session<T>(work: (client: Client, tools: DiscoveredTool[]) => Promise<T>): Promise<T> {
    const client = new Client({ name: 'discord-chatbot', version: '1.0.0' });
    const transport = this.transport();
    try {
      await client.connect(transport, { timeout: TIMEOUT_MS });
      // Which tools run without a confirmation is decided by their names, which mean that only on Malachite.
      if (client.getServerVersion()?.name !== SERVER_NAME) {
        throw new MalachiteError('The MCP server at the other end is not Malachite, so the bot uses none of its tools.');
      }
      const remember = this.offered.ask();
      const listed = listedToolsSchema.parse((await client.listTools(undefined, { timeout: TIMEOUT_MS })).tools);
      const tools = listed.filter((tool: DiscoveredTool): boolean => !WITHHELD_TOOLS.has(tool.name));
      remember(tools);
      return await work(client, tools);
    } catch (cause) {
      if (cause instanceof MalachiteError) throw cause;
      throw new MalachiteError(
        this.options.url === undefined
          ? 'Could not reach Malachite. Check that it is running, and MALACHITE_AGENT_ID and MALACHITE_MLC_PATH.'
          : 'Could not reach Malachite. Check that the server is running, and MALACHITE_MCP_URL and MALACHITE_MCP_TOKEN.',
        { cause },
      );
    } finally {
      // A server that keeps sessions is told that this one is over. What the call gave stands either way, and the
      // error could name the address, so only the fact is logged. Closing the client ends a request still under way.
      if (transport instanceof StreamableHTTPClientTransport) {
        await untilStopped(transport.terminateSession(), AbortSignal.timeout(GOODBYE_MS)).catch((): void =>
          console.warn('Could not end an MCP session.'),
        );
      }
      await client.close();
    }
  }

  /** A new connection to the server, not yet open. */
  private transport(): StdioClientTransport | StreamableHTTPClientTransport {
    const { options } = this;
    if (options.url !== undefined) {
      const headers: Record<string, string> = options.token ? { Authorization: `Bearer ${options.token}` } : {};
      return new StreamableHTTPClientTransport(new URL(options.url), {
        requestInit: { headers },
        // A redirect elsewhere must not take the token with it.
        redirectPolicy: 'same-origin',
      });
    }
    const { command, commandArgs = [], agentId, stderr = 'ignore' } = options;
    // `--no-autostart`: the bot never starts or restarts the daemon.
    return new StdioClientTransport({
      command,
      args: [...commandArgs, 'mcp', '--agent', agentId, '--no-autostart'],
      stderr,
    });
  }
}
