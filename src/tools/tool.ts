import { z } from 'zod';
import type { RefBook } from '../context/refBook';
import { type DiscoveredTool, type ToolArguments, toolArgumentsSchema, type ToolResult } from '../malachite/client';
import { Refusal } from '../refusal';

/** Who asked the question a tool is used for. */
export interface ToolAsker {
  /** Their Discord user id. */
  id: string;
  /** The name they go by in the server. */
  name: string;
  /** The roles they had in the server when they asked. */
  roleIds: readonly string[];
}

/** What a tool knows of the question it is used for. */
export interface ToolScope {
  /** The server the question was asked in. */
  guildId: string;
  /** The channel or thread it was asked in. */
  channelId: string;
  /** Who asked: a tool does nothing that they may not do. */
  asker: ToolAsker;
  /** The message that asked, when it was one. */
  messageId?: string;
  /** Whether only the asker sees the answer; everyone in the channel does otherwise. */
  private: boolean;
  /** The channels whose messages may be read for the asker. */
  readable: ReadonlySet<string>;
  /** Gives the messages a tool shows the numbers under which the model can cite them. */
  refs: RefBook;
  /** Gives the name under which a channel is shown to the model. */
  channelName: (channelId: string) => Promise<string>;
  /** The time zone in which the asker's times are read and written, such as `Europe/Berlin`. */
  timeZone: string;
  /** The bot's own Discord user id: its messages are shown as those of `you`, as in the prompt. */
  botId?: string;
  /**
   * The most estimated tokens the result may take, so that nothing of it is cut: other calls can run at the same time.
   * What one result may take at most when absent.
   */
  room?: number;
  /** Fires when the answer is no longer wanted. */
  signal?: AbortSignal;
}

/** A tool of the bot itself. It checks what its asker may do, so it runs without a confirmation. */
export interface OwnTool {
  /** How it is offered to the model. */
  definition: DiscoveredTool;
  /** What the app shows while it runs, such as `searching the messages for wifi`. */
  status: (args: ToolArguments) => string;
  /** Runs it. What the model can do something about is a result with an error; anything else is thrown. */
  run: (args: ToolArguments, scope: ToolScope) => Promise<ToolResult>;
}

/** What makes a tool. */
export interface ToolSpec<Input extends z.ZodObject> {
  /** What the model calls it by. */
  name: string;
  /** Tells the model what it does and when to use it. */
  description: string;
  /** Its arguments. The descriptions of the fields are for the model. */
  input: Input;
  /** What the app shows while it runs. */
  status: (input: z.output<Input>) => string;
  /** Does the work and gives the text for the model. A {@link Refusal} tells the model why it was not done. */
  run: (input: z.output<Input>, scope: ToolScope) => Promise<string>;
}

/** The JSON schema of the arguments as the model writes them: a field with a default may be left out. */
function schemaOf(input: z.ZodObject): ToolArguments {
  const { $schema: _, ...schema } = z.toJSONSchema(input, { io: 'input' });
  return toolArgumentsSchema.parse(schema);
}

/**
 * Makes a tool whose arguments are read before anything runs.
 *
 * @param spec Its name, what it is for, its arguments and what it does.
 * @returns The tool. Arguments that do not fit and refusals become results the model can read.
 */
export function defineTool<Input extends z.ZodObject>(spec: ToolSpec<Input>): OwnTool {
  const { name, description, input, status, run } = spec;
  return {
    definition: { name, description, inputSchema: schemaOf(input) },
    status: (args: ToolArguments): string => {
      const { success, data } = input.safeParse(args);
      return success ? status(data) : name;
    },
    run: async (args: ToolArguments, scope: ToolScope): Promise<ToolResult> => {
      const { success, data, error } = input.safeParse(args);
      if (!success) return { text: `Not run: the arguments do not fit.\n${z.prettifyError(error)}`, isError: true };
      try {
        return { text: await run(data, scope), isError: false };
      } catch (cause) {
        if (!(cause instanceof Refusal)) throw cause;
        return { text: cause.message, isError: true };
      }
    },
  };
}
