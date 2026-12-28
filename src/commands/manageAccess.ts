import {
  ApplicationCommandType,
  ContextMenuCommand,
  Declare,
  type MenuCommandContext,
  Middlewares,
  type UserCommandInteraction,
} from 'seyfert';
import { answerOrExplain, answerWith, lookUp, panelOf, subjectOf, viewOf } from '../discord/accessPanel';

@Declare({
  name: 'Manage access',
  type: ApplicationCommandType.User,
  contexts: ['Guild'],
  integrationTypes: ['GuildInstall'],
})
@Middlewares(['ownerOnly'])
/** The entry `Manage access` in the menu of a person: it opens their access panel, as `/access edit` does. */
export default class ManageAccess extends ContextMenuCommand {
  /**
   * @param ctx The use of the menu.
   * @returns Once the panel is shown, to the owner alone.
   */
  async run(ctx: MenuCommandContext<UserCommandInteraction>): Promise<void> {
    await ctx.deferReply(true);
    await answerOrExplain(ctx, async (): Promise<void> => {
      const view = await viewOf(ctx, await lookUp(ctx, subjectOf(ctx, 'user', ctx.target.id)));
      await answerWith(ctx, { ...panelOf(view), content: '' });
    });
  }
}
