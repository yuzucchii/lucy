import { Command, type CommandContext, Declare, MessageFlags, Middlewares } from 'seyfert';
import { actorOf } from '../discord/actor';
import { overviewPage } from '../help';

@Declare({
  name: 'help',
  description: 'What I can do for you, and how to start it',
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Middlewares(['needsChat'])
/** `/help`: everyone who may use the bot sees what it does for them, and nothing of what they may not use. */
export default class HelpCommand extends Command {
  /**
   * @param ctx The invocation.
   * @returns Once it is answered, for them alone.
   */
  override async run(ctx: CommandContext): Promise<void> {
    const { guildId, client } = ctx;
    const page = overviewPage({ services: client.services, actor: actorOf(ctx), guildId });
    await ctx.write({ ...page, flags: MessageFlags.Ephemeral });
  }
}
