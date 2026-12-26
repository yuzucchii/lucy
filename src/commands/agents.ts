import { Command, type CommandContext, createStringOption, Declare, MessageFlags, Middlewares, Options } from 'seyfert';
import { z } from 'zod';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import { splitMessage } from '../discord/split';
import type { AgentStatus } from '../malachite/gate';
import { Refusal } from '../refusal';

const options = {
  name: createStringOption({ description: 'One agent, to read its whole result' }),
};

/** 6000 is the most Discord lets a text option hold. */
const inputSchema = z.object({
  name: z.string('The agent name is not text.').max(6000, 'That agent name is too long.').optional(),
});

function describe({ name, status, summary, report }: AgentStatus): string {
  const result = report ?? summary;
  return result ? `**${name}**: ${status}\n${result}` : `**${name}**: ${status}`;
}

@Declare({
  name: 'agents',
  description: 'Owner and admins: the Malachite agents started from here',
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Options(options)
@Middlewares(['adminsOnly'])
/** `/agents`: the owner or an admin looks at the agents the bot started. */
export default class AgentsCommand extends Command {
  /**
   * @param ctx The invocation.
   * @returns Once it is answered.
   */
  override async run(ctx: CommandContext<typeof options>): Promise<void> {
    await ctx.deferReply(true);
    let text: string;
    try {
      const input = inputSchema.safeParse({ name: ctx.options.name });
      if (!input.success) {
        throw new Refusal(input.error.issues.map((issue: z.core.$ZodIssue): string => issue.message).join('\n'));
      }
      const agents = await ctx.client.services.gate.agents(ctx.author.id, input.data.name);
      text = agents.map(describe).join('\n\n') || 'No agent has been started from here yet.';
    } catch (error) {
      text = explain(ctx.client.logger, error);
    }
    const [first, ...rest] = splitMessage(text);
    await ctx.editOrReply({ content: first, allowed_mentions: NO_MENTIONS });
    for (const content of rest) {
      await ctx.followup({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
    }
  }
}
