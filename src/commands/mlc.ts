import {
  Command,
  type CommandContext,
  createBooleanOption,
  createStringOption,
  Declare,
  MessageFlags,
  Middlewares,
  Options,
} from 'seyfert';
import { z } from 'zod';
import { commandOutput } from '../discord/commandOutput';
import { explain } from '../discord/explain';
import { NO_MENTIONS, type Reply } from '../discord/reply';
import { Refusal } from '../refusal';

const COMMAND_MAX = 6000;

const options = {
  command: createStringOption({
    description: 'What you would type after mlc, for example: agent status',
    required: true,
    max_length: COMMAND_MAX,
  }),
  private: createBooleanOption({ description: 'Show the output only to you (on unless you turn it off)' }),
};

const inputSchema = z.object({
  command: z
    .string('The command is not text.')
    .min(1, 'There is no command.')
    .max(COMMAND_MAX, `The command may have at most ${COMMAND_MAX} characters.`),
  private: z.boolean('`private` is either true or false.').default(true),
});

@Declare({
  name: 'mlc',
  description: "Owner only: run a command of Malachite's command line",
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Options(options)
@Middlewares(['ownerOnly'])
/** `/mlc`: the owner types a command of `mlc`, and it runs as typed. */
export default class MlcCommand extends Command {
  /**
   * @param ctx The invocation.
   * @returns Once the output is shown.
   */
  override async run(ctx: CommandContext<typeof options>): Promise<void> {
    const { gate } = ctx.client.services;
    const input = inputSchema.safeParse({ command: ctx.options.command, private: ctx.options.private });
    // Refusals are private whatever was asked for: they are for whoever typed.
    const ephemeral = !input.success || input.data.private;
    const flags = ephemeral ? MessageFlags.Ephemeral : undefined;
    await ctx.deferReply(ephemeral);

    let replies: Reply[];
    try {
      if (!input.success) {
        throw new Refusal(input.error.issues.map((issue: z.core.$ZodIssue): string => issue.message).join('\n'));
      }
      replies = commandOutput(await gate.typed(ctx.author.id, input.data.command));
    } catch (error) {
      replies = [{ content: explain(ctx.client.logger, error), allowed_mentions: NO_MENTIONS }];
    }

    const [first, ...rest] = replies;
    await ctx.editOrReply({ ...first });
    for (const reply of rest) await ctx.followup({ ...reply, flags });
  }
}
