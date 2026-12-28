import { Command, type CommandContext, Declare, Middlewares } from 'seyfert';
import { explain } from '../discord/explain';
import { displayName } from '../discord/record';
import { NO_MENTIONS } from '../discord/reply';
import { statusEmbed } from '../status';

@Declare({
  name: 'status',
  description: 'Owner only: whether everything is all right, and what to do where it is not',
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Middlewares(['ownerOnly'])
/** `/status`: the owner sees how the bot stands, and what mends it where something is wrong. */
export default class StatusCommand extends Command {
  /**
   * @param ctx The invocation.
   * @returns Once it is answered.
   */
  override async run(ctx: CommandContext): Promise<void> {
    const { client, guildId, interaction } = ctx;
    // Discord offers the command in servers only.
    if (!guildId) return;
    await ctx.deferReply(true);
    try {
      const report = await client.services.status.read(ctx.author.id, guildId, {
        permissions: interaction.appPermissions.bits,
        type: interaction.channel.type,
      });
      await ctx.editResponse({ embeds: [statusEmbed(displayName(client.me), report)], allowed_mentions: NO_MENTIONS });
    } catch (error) {
      await ctx.editResponse({ content: explain(client.logger, error), allowed_mentions: NO_MENTIONS });
    }
  }
}
