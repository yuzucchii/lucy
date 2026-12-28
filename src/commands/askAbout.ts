import { ApplicationCommandType, ContextMenuCommand, Declare, MessageFlags, Middlewares } from 'seyfert';
import { DISCORD_WAIT_MS } from '../config';
import { aboutForm, keepFor, type MessageMenuContext, pointedAt, requireReadable } from '../digest';
import { actorOf } from '../discord/actor';
import { explain } from '../discord/explain';
import { displayName } from '../discord/record';
import { NO_MENTIONS } from '../discord/reply';
import { inTime } from '../inTime';

@Declare({
  name: 'Ask about this',
  type: ApplicationCommandType.Message,
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Middlewares(['needsChat'])
/** `Ask about this` in the menu of a message: opens a form for a question about it. */
export default class AskAboutMenu extends ContextMenuCommand {
  /**
   * @param ctx The menu that was used, with the message.
   * @returns Once the form is open, or they were told why it is not.
   */
  override async run(ctx: MessageMenuContext): Promise<void> {
    const { client, guildId, channelId, author, target } = ctx;
    if (!guildId) return;
    const actor = actorOf(ctx);
    const request = { guildId, channelId, asker: { ...actor, name: displayName(author) } };
    try {
      pointedAt(client, guildId, target);
      // Discord opens a form within three seconds or never. When this takes longer the form opens all the same: it
      // shows nothing of the message, and whether they can read that is asked again once it is sent.
      await inTime(requireReadable(client, request), DISCORD_WAIT_MS);
      if (!client.services.access.can(actor, 'chat')) return;
      keepFor(client, author.id, target);
      await ctx.modal(aboutForm(target.id));
    } catch (error) {
      const content = explain(client.logger, error);
      if (!client.services.access.can(actor, 'chat')) return;
      await ctx.editOrReply({ content, flags: MessageFlags.Ephemeral, allowed_mentions: NO_MENTIONS });
    }
  }
}
