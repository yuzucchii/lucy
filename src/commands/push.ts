import { Command, type CommandContext, createStringOption, Declare, MessageFlags, Middlewares, Options } from 'seyfert';
import { z } from 'zod';
import type { Answer } from '../answer';
import { callCard } from '../discord/confirmCard';
import { explain } from '../discord/explain';
import { PUSH_TOOL, pushArgumentsSchema } from '../malachite/push';
import { Refusal } from '../refusal';

const options = {
  project: createStringOption({ description: 'The Malachite project', required: true, max_length: 200 }),
  branch: createStringOption({ description: 'The branch on the remote (malachite/main unless given)', max_length: 200 }),
};

@Declare({
  name: 'push',
  description: "Owner only: push a project's main branch to its git remote",
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Options(options)
@Middlewares(['ownerOnly'])
/** `/push`: the owner proposes a push, to be confirmed with a button. */
export default class PushCommand extends Command {
  /**
   * @param ctx The invocation.
   * @returns Once it is answered.
   */
  override async run(ctx: CommandContext<typeof options>): Promise<void> {
    // The export and the look at the remote take longer than Discord waits for an answer.
    await ctx.deferReply(true);
    try {
      const input = pushArgumentsSchema.safeParse({ project: ctx.options.project, branch: ctx.options.branch });
      if (!input.success) {
        throw new Refusal(input.error.issues.map((issue: z.core.$ZodIssue): string => issue.message).join('\n'));
      }
      const call = { tool: PUSH_TOOL, args: input.data };
      // There is no model to go on once it has run: the card shows what git printed.
      const resume = (): Promise<Answer> => Promise.resolve({ replies: [], reactions: [] });
      const held = await ctx.client.services.gate.proposeCall(ctx.author.id, call, resume);
      await ctx.editOrReply({ ...callCard(held, call), flags: MessageFlags.Ephemeral });
    } catch (error) {
      await ctx.editOrReply({ content: explain(ctx.client.logger, error), flags: MessageFlags.Ephemeral });
    }
  }
}
