import { Command, type CommandContext, createStringOption, Declare, MessageFlags, Middlewares, Options } from 'seyfert';
import { z } from 'zod';
import { spawnCard } from '../discord/confirmCard';
import { explain } from '../discord/explain';
import { Refusal } from '../refusal';

const TASK_MAX = 6000;

const options = {
  task: createStringOption({
    description: 'The complete task for the new agent',
    required: true,
    max_length: TASK_MAX,
  }),
};

const inputSchema = z.object({
  task: z
    .string('The task is not text.')
    .min(1, 'The task is empty.')
    .max(TASK_MAX, `The task may have at most ${TASK_MAX} characters.`),
});

@Declare({
  name: 'spawn',
  description: 'Owner and admins: start a Malachite agent with a task',
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Options(options)
@Middlewares(['adminsOnly'])
/** `/spawn`: the owner or an admin proposes a task for a new agent, to be confirmed with a button. */
export default class SpawnCommand extends Command {
  /**
   * @param ctx The invocation.
   * @returns Once it is answered.
   */
  override async run(ctx: CommandContext<typeof options>): Promise<void> {
    try {
      const input = inputSchema.safeParse({ task: ctx.options.task });
      if (!input.success) {
        throw new Refusal(input.error.issues.map((issue: z.core.$ZodIssue): string => issue.message).join('\n'));
      }
      const { id, task } = ctx.client.services.gate.propose(ctx.author.id, input.data.task);
      await ctx.editOrReply({ ...spawnCard(id, task), flags: MessageFlags.Ephemeral });
    } catch (error) {
      await ctx.editOrReply({ content: explain(ctx.client.logger, error), flags: MessageFlags.Ephemeral });
    }
  }
}
