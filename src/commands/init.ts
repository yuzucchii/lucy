import { Command, type CommandContext, Declare, Middlewares } from 'seyfert';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import type { InitReport } from '../lucy';

/** What `/init` tells the owner it did. */
function summary({ channelId, created, outdated }: InitReport): string {
  const lines = [
    `<#${channelId}> ${created ? 'is made' : 'is there already'}. Whoever may use the bot writes there and gets an answer, no mention needed.`,
  ];
  if (outdated) {
    lines.push(
      'Who can see it is not right, and changing it takes the Manage Roles permission. Give the bot that and run /init again, or change the channel\'s permissions yourself.',
    );
  }
  return lines.join('\n');
}

@Declare({
  name: 'init',
  description: 'Owner only: a #lucy channel where the bot answers without a mention',
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Middlewares(['ownerOnly'])
/** `/init`: the owner gets a private channel where the bot answers every allowed user. */
export default class InitCommand extends Command {
  /**
   * @param ctx The invocation.
   * @returns Once it is answered.
   */
  override async run(ctx: CommandContext): Promise<void> {
    // Making a channel can take longer than Discord waits for an answer.
    await ctx.deferReply(true);
    let answer: string;
    try {
      const { guildId } = ctx;
      if (!guildId) return;
      answer = summary(await ctx.client.services.lucy.init(ctx.author.id, guildId));
    } catch (error) {
      answer = explain(ctx.client.logger, error);
    }
    await ctx.editResponse({ content: answer, allowed_mentions: NO_MENTIONS });
  }
}
