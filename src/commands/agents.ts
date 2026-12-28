import { Command, type CommandContext, createStringOption, Declare, MessageFlags, Middlewares, Options } from 'seyfert';
import { z } from 'zod';
import { actorOf } from '../discord/actor';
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
  description: 'What the Malachite agents started from here are doing',
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Options(options)
@Middlewares(['needsStatus'])
/** `/agents`: whoever may see what agents do looks at those the bot started. */
export default class AgentsCommand extends Command {
  /**
   * @param ctx The invocation.
   * @returns Once it is answered.
   */
  override async run(ctx: CommandContext<typeof options>): Promise<void> {
    const { gate, access } = ctx.client.services;
    await ctx.deferReply(true);
    let text: string;
    try {
      const input = inputSchema.safeParse({ name: ctx.options.name });
      if (!input.success) {
        throw new Refusal(input.error.issues.map((issue: z.core.$ZodIssue): string => issue.message).join('\n'));
      }
      const agents = await gate.agents(ctx.author.id, input.data.name);
      text = agents.map(describe).join('\n\n') || 'No agent has been started from here yet.';
    } catch (error) {
      text = explain(ctx.client.logger, error);
    }
    // Who may no longer use the bot by now gets no answer, as anywhere else: what Discord shows meanwhile goes too.
    if (!access.can(actorOf(ctx), 'chat')) return ctx.deleteResponse();
    const [first, ...rest] = splitMessage(text);
    await ctx.editOrReply({ content: first, allowed_mentions: NO_MENTIONS });
    for (const content of rest) {
      await ctx.followup({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
    }
  }
}
