import type { AccessList, Actor } from '../access';
import type { ToolArguments, ToolResult } from '../malachite/client';
import type { Permission } from '../models/accessEntry';
import { thinkTool } from './think';
import type { OwnTool, ToolScope } from './tool';

/** The bot's own tools, sorted by what it takes to be given them. */
export interface OwnToolSets {
  /** For everyone the bot answers: the messages they can read themselves. */
  readonly messages: readonly OwnTool[];
  /** For whoever may have things looked up on the web; none while that is switched off. */
  readonly web: readonly OwnTool[];
  /** For whoever may have reminders. */
  readonly reminders: readonly OwnTool[];
}

/** What it takes to say which tools someone is given. */
export interface OwnToolServices {
  /** Who may do what. */
  readonly access: Pick<AccessList, 'can' | 'refusal'>;
  /** All the tools there are. */
  readonly ownTools: OwnToolSets;
}

/**
 * Says which of the bot's own tools the model is given to answer someone, by what they may do at that moment. Those that
 * take a permission look again each time they run, because an answer can take a while: they need not do so themselves.
 *
 * @param services Who may do what, and the tools.
 * @param actor Who asks.
 * @returns The tools: always the one for thinking.
 */
export function ownToolsFor({ access, ownTools }: OwnToolServices, actor: Actor): OwnTool[] {
  const taking = (permission: Permission, tools: readonly OwnTool[]): OwnTool[] =>
    access.can(actor, permission) ? tools.map((tool: OwnTool): OwnTool => guarded(tool, permission, access)) : [];
  return [
    thinkTool,
    ...ownTools.messages,
    ...taking('web', ownTools.web),
    ...taking('reminders', ownTools.reminders),
  ];
}

/** The same tool, which tells the model what is missing when whoever it is used for has lost the permission since. */
function guarded(tool: OwnTool, permission: Permission, access: OwnToolServices['access']): OwnTool {
  return {
    ...tool,
    run: async (args: ToolArguments, scope: ToolScope): Promise<ToolResult> => {
      const refusal = access.refusal(scope.asker, permission);
      return refusal === undefined ? tool.run(args, scope) : { text: refusal, isError: true };
    },
  };
}
