import type { ToolArguments, ToolResult } from '../malachite/client';
import type { OwnTool, ToolScope } from './tool';

/** The bot's own tools, and what they are used for. */
export interface OwnTools {
  /** The tools. Each does only what its asker may do, so they run without being judged or confirmed. */
  tools: readonly OwnTool[];
  /** The question they are used for. */
  scope: ToolScope;
  /** Told what a tool threw, for the log: the model hears only that it did not work. */
  onError: (tool: string, error: unknown) => void;
}

/**
 * Says what one of the bot's own tools is about to do.
 *
 * @param tool The tool.
 * @param args Its arguments, not yet read.
 * @param own Who is told when it cannot say.
 * @returns Its status, or its name when the status function or the check of the arguments throws: what is shown while
 *   a tool runs decides nothing about the request.
 */
export function statusOf(tool: OwnTool, args: ToolArguments, { onError }: OwnTools): string {
  try {
    return tool.status(args);
  } catch (error) {
    onError(tool.definition.name, error);
    return tool.definition.name;
  }
}

/**
 * Runs one of the bot's own tools.
 *
 * @param tool The tool.
 * @param args Its arguments, not yet read.
 * @param own What it is used for, and who is told when it fails.
 * @param now What holds for this one call: the room for its result, and what fires when the answer is no longer wanted.
 * @returns What it gave back. Rejects only when it ended because of the signal.
 */
export async function runOwnTool(
  tool: OwnTool,
  args: ToolArguments,
  { scope, onError }: OwnTools,
  now: Pick<ToolScope, 'room' | 'signal'>,
): Promise<ToolResult> {
  try {
    return await tool.run(args, { ...scope, ...now });
  } catch (error) {
    // What was stopped has not failed.
    if (now.signal?.aborted) throw error;
    onError(tool.definition.name, error);
    return { text: 'That did not work.', isError: true };
  }
}
