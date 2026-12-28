import { Command, type CommandContext, Declare, Middlewares } from 'seyfert';
import { explain } from '../discord/explain';
import { NO_MENTIONS } from '../discord/reply';
import { introduce } from '../discord/welcome';
import type { InitReport } from '../lucy';

/** What `/init` tells the owner it did, and whether the channel begins as it should. */
function summary({ channelId, created, outdated }: InitReport, introduced: boolean): string {
  const lines = [
    `<#${channelId}> ${created ? 'is made' : 'is there already'}. Whoever may use the bot writes there and gets an answer, no mention needed.`,
  ];
  if (!introduced) lines.push('My introduction is missing there: Discord did not take it. The log says why.');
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
      const { client, guildId } = ctx;
      if (!guildId) return;
      const report = await client.services.lucy.init(ctx.author.id, guildId);
      // In a channel that was there before, people have written since, or the introduction stands there already.
      const introduced = !report.created || (await introduce(client, report.channelId));
      answer = summary(report, introduced);
    } catch (error) {
      answer = explain(ctx.client.logger, error);
    }
    await ctx.editResponse({ content: answer, allowed_mentions: NO_MENTIONS });
  }
}
