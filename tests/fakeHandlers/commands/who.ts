import {
  ApplicationCommandType,
  ContextMenuCommand,
  Declare,
  type MenuCommandContext,
  MessageFlags,
  Middlewares,
  type UserCommandInteraction,
} from 'seyfert';

@Declare({ name: 'Who Is This', type: ApplicationCommandType.User })
@Middlewares(['needsChat'])
/** An entry in the menu of a person that names them to whoever used it, and says when they are not in the server. */
export default class WhoMenu extends ContextMenuCommand {
  /**
   * @param ctx The use of the menu.
   * @returns Once it is answered.
   */
  async run(ctx: MenuCommandContext<UserCommandInteraction>): Promise<void> {
    const { resolved, targetId } = ctx.interaction.data;
    const where = Object.keys(resolved.members ?? {}).includes(targetId) ? '' : ', who is not here';
    await ctx.write({ content: `This is ${ctx.target.username}${where}.`, flags: MessageFlags.Ephemeral });
  }
}
