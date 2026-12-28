import {
  ApplicationCommandType,
  ContextMenuCommand,
  Declare,
  type MenuCommandContext,
  type MessageCommandInteraction,
  MessageFlags,
  Middlewares,
} from 'seyfert';

@Declare({ name: 'Quote This', type: ApplicationCommandType.Message })
@Middlewares(['needsChat'])
/** An entry in the menu of a message that repeats it to whoever used it. */
export default class QuoteMenu extends ContextMenuCommand {
  /**
   * @param ctx The use of the menu.
   * @returns Once it is answered.
   */
  async run(ctx: MenuCommandContext<MessageCommandInteraction>): Promise<void> {
    const { author, content } = ctx.target;
    await ctx.write({ content: `${author.username} wrote: ${content}`, flags: MessageFlags.Ephemeral });
  }
}
